// John's voice: Qwen3-TTS copying a short recording, run on the graphics card by the
// llama.cpp engine that LM Studio / Bionic installs. Everything stays on this computer.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "voice");
const MODEL = join(DIR, "Qwen3-TTS-12Hz-1.7B-Base-Q8_0.gguf"), CODEC = join(DIR, "mmproj-Qwen3-TTS-12Hz-1.7B-Base-bf16.gguf");
const BACKENDS = join(homedir(), ".lmstudio", "extensions", "backends"), PREFIX = "llama.cpp-win-x86_64-vulkan-avx2-";
let engine = null; // { child, url, key, ready }

function findEngine() {
  if (process.env.JOHN_VOICE_ENGINE) return process.env.JOHN_VOICE_ENGINE;
  const names = existsSync(BACKENDS) ? readdirSync(BACKENDS).filter((n) => n.startsWith(PREFIX)) : [];
  const version = (n) => n.slice(PREFIX.length).split(".").map(Number);
  names.sort((a, b) => { const x = version(a), y = version(b); return y[0] - x[0] || y[1] - x[1] || y[2] - x[2]; });
  const exe = names.map((n) => join(BACKENDS, n, "llama-server.exe")).find(existsSync);
  if (!exe) throw new Error("I can't find the voice engine. It comes with LM Studio's Vulkan llama.cpp runtime.");
  return exe;
}

const freePort = () => new Promise((ok, no) => {
  const s = createServer().once("error", no).listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); });
});

async function launch(mine) {
  const exe = findEngine();
  for (const f of [MODEL, CODEC]) if (!existsSync(f)) throw new Error("My voice files are missing from the voice folder.");
  const port = await freePort();
  if (engine !== mine) throw new Error("Voice was turned off.");
  mine.url = `http://127.0.0.1:${port}`;
  // The key keeps other programs and web pages from using the engine.
  mine.child = spawn(exe, ["-m", MODEL, "-mm", CODEC, "--host", "127.0.0.1", "--port", String(port), "-ngl", "99", "-c", "4096", "-np", "1", "--no-ui", "--sleep-idle-seconds", "14400"],
    { cwd: dirname(exe), windowsHide: true, stdio: "ignore", env: { ...process.env, LLAMA_API_KEY: mine.key } });
  let gone = false;
  mine.child.on("error", () => (gone = true));
  mine.child.on("exit", () => { gone = true; if (engine === mine) engine = null; });
  for (let i = 0; i < 240 && !gone; i++) {
    if (await fetch(mine.url + "/health").then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("My voice engine wouldn't start.");
}

function start() {
  if (engine) return engine;
  const mine = (engine = { key: randomBytes(24).toString("hex") });
  mine.ready = launch(mine).catch((e) => { mine.child?.kill(); if (engine === mine) engine = null; throw e; });
  return mine;
}

let unload = null;
export function stop() { clearTimeout(unload); engine?.child?.kill(); engine = null; }
// Voice off: stay loaded for a while in case it's wanted again, then free the graphics memory.
export function rest() { clearTimeout(unload); unload = setTimeout(stop, 10 * 60_000); unload.unref(); }
process.on("exit", stop);

function clip() {
  const name = process.env.JOHN_VOICE || "long";
  try {
    return { speaker_ref_b64: readFileSync(join(DIR, name + ".wav")).toString("base64"), speaker_ref_text: readFileSync(join(DIR, name + ".txt"), "utf8").trim() };
  } catch { throw new Error(`I can't find ${name}.wav and ${name}.txt in the voice folder.`); }
}

export async function say(text, signal) {
  const e = start();
  await e.ready;
  let r;
  try {
    r = await fetch(e.url + "/tts", { method: "POST", signal, headers: { "content-type": "application/json", authorization: `Bearer ${e.key}` },
      body: JSON.stringify({ input: text, lang: "en", seed: 7, ...clip() }) });
    if (r.ok) return Buffer.from(await r.arrayBuffer());
  } catch (err) {
    if (signal?.aborted || !(err instanceof TypeError)) throw err;
    throw new Error("My voice engine stopped working.");
  }
  throw new Error((await r.json().catch(() => null))?.error?.message ?? `My voice engine returned an error (${r.status}).`);
}

// Loads the voice and makes the slow first line ahead of time, then checks it can keep up with speech.
// `idle` means it's only being loaded in case it's wanted, so it may be unloaded again.
export async function warm(idle) {
  if (idle) rest(); else clearTimeout(unload);
  const e = start();
  e.checked ??= (async () => {
    await say("Hm.");
    const t = performance.now(), wav = await say("Right, that seems to be working.");
    return { ratio: (performance.now() - t) / 1000 / ((wav.length - 44) / wav.readUInt32LE(28)) };
  })();
  try { return await e.checked; } catch (err) { e.checked = undefined; throw err; }
}
