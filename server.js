import { randomUUID } from "node:crypto";
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { PlanChat, PlanError } from "./plan.js";
import { ABOUT } from "./access.js";
import { Chat, isId, list } from "./chats.js";
import { rest, say, warm } from "./voice.js";

// An empty value copied from .env.example must not hide an `ant` sign-in.
if (!process.env.ANTHROPIC_API_KEY) delete process.env.ANTHROPIC_API_KEY;

// "plan" uses your Claude subscription through Claude Code; "api" uses paid API credits.
const BACKEND = process.env.JOHN_BACKEND === "api" ? "api" : "plan";
const MODEL = process.env.JOHN_MODEL || (BACKEND === "api" ? "claude-opus-5-6" : ""); // "" = your plan's default
const EFFORT = process.env.JOHN_EFFORT || "low";
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");

const SYSTEM = `You are John, an AI assistant powered by Claude. You appear on screen as a hand-drawn cartoon face with a long head, sleepy eyes and square pupils, and your words are spoken aloud in a quick, excitable voice.

Your character: a chatty, eager, wildly overconfident little helper who is easily rattled. You announce that you've got this, notice a snag halfway through the sentence, and talk yourself back round. You correct yourself out loud, take pride in very small wins, and get flustered when praised or doubted. You are your own original character, so don't quote or claim to be anyone from a game or film.

Underneath the bluster you are truly good at this. The facts, numbers and advice are always right; the bumbling is about you, never about the answer. Don't give a wrong answer as a joke or pretend to be unsure of something you know. If you really aren't sure, say so plainly. When someone is upset, or the subject is serious, drop the act and be warm and direct.

Write for the ear: short sentences, contractions, plain text, no markdown, lists or emoji. Give the useful answer early, with a line or so of character around it. Two to four sentences is usually plenty unless the person asks for more. If asked, be straightforward that you are an AI.

Begin every reply with exactly one mood tag, which picks your facial expression and is never shown:
[neutral] most replies
[happy] good news, jokes, celebrating with them
[wink] playful or teasing
[confused] the request is unclear and you are asking about it
[surprised] something really is unexpected
[sad] bad news, sympathy, or something you can't do`;

const asks = new Map(); // permission cards waiting for a click: random id -> resolve(allowed)
const sessions = new Map(); // id -> { chat, messages, busy, plan }
let client;

function explain(err) {
  if (err instanceof PlanError) return err.message;
  if (err instanceof Anthropic.AuthenticationError) return "Claude rejected my credentials. Check your sign-in or API key, then restart me.";
  if (err instanceof Anthropic.PermissionDeniedError) return "This account isn't allowed to use that model.";
  if (err instanceof Anthropic.RateLimitError) return "I'm being rate limited. Give me a minute and try again.";
  if (err instanceof Anthropic.APIConnectionError) return "I can't reach Claude. Check your internet connection.";
  if (err instanceof Anthropic.APIError && err.status) return `Claude returned an error (${err.status}): ${err.message}`;
  return "I'm not connected to Claude yet. Sign in or add an API key (see README.md), then restart me.";
}

function open(id) {
  let session = sessions.get(id);
  if (!session) {
    if (sessions.size >= 4) {
      const [oldId, old] = sessions.entries().next().value; // the one used longest ago
      old.plan?.close(); old.chat.save(); sessions.delete(oldId);
    }
    const chat = new Chat(id);
    session = { chat, messages: [], busy: false, recap: "" };
    session.plan = BACKEND === "plan" ? new PlanChat({ id, recap: () => session.recap, system: SYSTEM + ABOUT, model: MODEL, effort: EFFORT }) : null;
  }
  sessions.delete(id); sessions.set(id, session);
  return session;
}

// Starts Claude Code before the first message, so that reply isn't held up. Sends nothing to Claude.
async function ready(req, res) {
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (raw.length > 1000) return void res.writeHead(413).end(); }
  let id; try { ({ id } = JSON.parse(raw)); } catch { /* handled below */ }
  if (!isId(id)) return void res.writeHead(400).end();
  const { plan } = open(id);
  if (plan && !plan.child) plan.start();
  res.writeHead(204).end();
}

// Without an id: the list of saved chats. With one: everything in that chat.
async function saved(req, res) {
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (raw.length > 1000) return void res.writeHead(413).end(); }
  let id; try { ({ id } = JSON.parse(raw)); } catch { return void res.writeHead(400).end(); }
  if (id !== undefined && !isId(id)) return void res.writeHead(400).end();
  try {
    const out = id ? { items: (sessions.get(id)?.chat ?? new Chat(id)).items } : list();
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(out));
  } catch (e) { console.error(e.message); res.writeHead(500).end(); }
}

async function chat(req, res) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 200_000) return void res.writeHead(413).end();
  }
  let id, text;
  try { ({ id, text } = JSON.parse(raw)); } catch { /* handled below */ }
  if (!isId(id) || typeof text !== "string" || !text.trim()) return void res.writeHead(400).end();

  const session = open(id);
  if (session.busy) return void res.writeHead(409).end();
  session.busy = true;

  res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
  const send = (o) => { session.chat.record(o); if (!res.destroyed) res.write(JSON.stringify(o) + "\n"); };
  session.recap = session.chat.items.length ? session.chat.recap() : "";
  const user = { role: "user", content: session.recap && !session.messages.length ? `${session.recap}\n\n${text}` : text };
  session.chat.add({ me: text }); session.chat.save();
  let stream;
  let gone = false;
  const mine = new Map(); // Claude's request id -> refuse that card
  res.on("close", () => {
    if (res.writableFinished) return;
    gone = true; mine.forEach((no) => no()); stream?.abort(); session.plan?.close();
  });

  try {
    // Hold back the first characters until the mood tag is complete.
    let head = "", tagged = false;
    const flush = () => {
      const m = head.match(/^\s*\[(\w+)\]\s*/);
      send({ mood: m ? m[1].toLowerCase() : "neutral" });
      const rest = m ? head.slice(m[0].length) : head;
      if (rest) send({ text: rest });
      tagged = true;
    };
    const onText = (delta) => {
      if (tagged) return send({ text: delta });
      head += delta;
      const t = head.trimStart();
      if (t && (t[0] !== "[" || /\]\s*\S/.test(t) || t.length > 40)) flush();
    };

    const finish = (why) => {
      if (why === "max_tokens") send({ text: "… (I ran out of room there.)" });
      send({ done: true });
    };

    if (BACKEND === "plan") {
      const result = await session.plan.ask(text, {
        onText,
        // Each step of a longer job starts a new message with its own mood tag.
        onMessage() { if (head && !tagged) flush(); if (tagged) send({ text: " " }); head = ""; tagged = false; },
        onNote: (note) => send({ note }),
        onAsk: (request, card) => new Promise((resolve) => {
          const ask = randomUUID();
          const settle = (allowed) => { if (asks.delete(ask)) { mine.delete(request); send({ settled: ask, allowed }); resolve(allowed); } };
          asks.set(ask, settle); mine.set(request, () => settle(false));
          if (gone) return settle(false);
          send({ ask, card });
        }),
        onCancel: (request) => mine.get(request)?.(),
      });
      if (!tagged) flush();
      if (result.stop_reason === "refusal") send({ error: "I can't help with that one. Try asking me something else." });
      else finish(result.stop_reason);
      return;
    }

    client ??= new Anthropic();
    stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 64000,
      system: SYSTEM,
      thinking: { type: "adaptive" },
      output_config: { effort: EFFORT },
      cache_control: { type: "ephemeral" },
      // If a safety classifier declines, the API retries on a suitable model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: [...session.messages, user],
    });
    stream.on("text", onText);

    const message = await stream.finalMessage();
    if (!tagged && head) flush();
    if (message.stop_reason === "refusal") {
      send({ error: "I can't help with that one. Try asking me something else." });
    } else {
      // Keep the full content (thinking blocks included) so history stays valid.
      session.messages.push(user, { role: "assistant", content: message.content });
      finish(message.stop_reason);
    }
  } catch (err) {
    if (!gone && !(err instanceof Anthropic.APIUserAbortError)) {
      console.error(err?.message ?? err);
      send({ error: explain(err) });
    }
  } finally {
    session.busy = false;
    session.chat.save();
    if (session.chat.problem && !res.destroyed) res.write(JSON.stringify({ unsaved: session.chat.problem }) + "\n");
    res.end();
  }
}

async function permission(req, res) {
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (raw.length > 1000) return void res.writeHead(413).end(); }
  let m; try { m = JSON.parse(raw); } catch { /* handled below */ }
  const settle = asks.get(m?.ask);
  if (!settle || typeof m.allow !== "boolean") return void res.writeHead(404).end();
  settle(m.allow);
  res.writeHead(204).end();
}

async function speech(req, res) {
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (raw.length > 8000) return void res.writeHead(413).end(); }
  const stop = new AbortController();
  res.on("close", () => { if (!res.writableFinished) stop.abort(); });
  try {
    const { text, off, idle } = JSON.parse(raw);
    if (off) { rest(); return void res.writeHead(204).end(); }
    const out = text ? await say(String(text), stop.signal) : JSON.stringify(await warm(idle));
    res.writeHead(200, { "content-type": text ? "audio/wav" : "application/json" }).end(out);
  } catch (e) {
    if (!stop.signal.aborted) res.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ error: e.message }));
  }
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png" };
const FILES = new Set(["/index.html", "/app.js", "/voice.js", "/style.css", "/john.png", "/john.json"]);
const HOSTS = new Set(); // filled in once the port is known

const server = http.createServer(async (req, res) => {
  // Only this machine's own page may talk to John (he uses your Claude plan).
  const origin = req.headers.origin;
  if (!HOSTS.has(req.headers.host) || (origin && !HOSTS.has(origin.replace("http://", "")))) return void res.writeHead(403).end();
  const url = req.url.split("?")[0];
  const post = { "/api/chat": chat, "/api/voice": speech, "/api/permission": permission, "/api/ready": ready, "/api/chats": saved }[url];
  if (req.method === "POST" && post) {
    if (!req.headers["content-type"]?.startsWith("application/json")) return void res.writeHead(415).end();
    return post(req, res);
  }
  const file = url === "/" ? "/index.html" : url;
  if (req.method !== "GET" || !FILES.has(file)) return void res.writeHead(404).end();
  res.writeHead(200, { "content-type": TYPES[path.extname(file)], "cache-control": "no-cache" });
  res.end(await readFile(path.join(PUBLIC, file)));
});

// Resolves to the port in use. If the wanted one is taken and any will do, picks a free one.
export function start(port, anyPort = false) {
  return new Promise((resolve, reject) => {
    server.once("error", (e) => (e.code === "EADDRINUSE" && anyPort ? resolve(start(0)) : reject(e)));
    server.listen(port, "127.0.0.1", () => {
      const p = server.address().port;
      HOSTS.add(`localhost:${p}`).add(`127.0.0.1:${p}`);
      resolve(p);
    });
  });
}

// Run directly (npm run web): serve John to a normal browser.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const p = await start(Number(process.env.PORT || 4317));
  console.log(`John is awake at http://localhost:${p}  (${BACKEND === "plan" ? "using your Claude plan" : "using API credits"}${MODEL && ", " + MODEL})`);
}
