import { createVoice } from "./voice.js";

const $ = (id) => document.getElementById(id);
const canvas = $("john"), ctx = canvas.getContext("2d"), log = $("log"), input = $("input"), sendBtn = $("send");
const still = matchMedia("(prefers-reduced-motion: reduce)");

// ---------- face: plays the tags exported from John_Assistant.aseprite ----------
const sheet = new Image();
sheet.src = "john.png";
const [data] = await Promise.all([fetch("john.json").then((r) => r.json()), sheet.decode()]);
const tags = Object.fromEntries(data.meta.frameTags.map((t) => [t.name, t]));
const STILL = { thinking: 3, happy: 0, wink: 2, surprised: 3, sleeping: 3, talk: 1 }; // frame shown with reduced motion

const face = {
  shape: null, name: "", frame: 0, left: 0, loops: Infinity, next: "idle", hushed: false,
  play(name, loops = Infinity, next = "idle") {
    if (this.name === name && loops === Infinity) return;
    Object.assign(this, { name, loops, next, hushed: false, frame: tags[name].from + (still.matches ? STILL[name] ?? 0 : 0) });
    this.left = data.frames[this.frame].duration;
    canvas.setAttribute("aria-label", `John, ${name.replace("_", " ")}`);
    this.draw();
  },
  draw() {
    const { x, y, w, h } = data.frames[this.shape ?? (this.hushed ? tags.idle.from : this.frame)].frame;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(sheet, x, y, w, h, 0, 0, w, h);
  },
  tick(ms) {
    this.left -= ms;
    while (this.left <= 0) {
      const t = tags[this.name];
      if (this.frame < t.to && !still.matches) this.frame++;
      else if (--this.loops <= 0) return this.play(this.next);
      else if (!still.matches) this.frame = t.from;
      this.left += data.frames[this.frame].duration;
    }
    this.draw();
  },
};

// ---------- what John does when nobody is asking him anything ----------
let busy = false, lastTouch = performance.now(), nextGlance = lastTouch + 12000;
function resting(now) {
  if (busy) return;
  if (face.name === "idle" && now - lastTouch > 90000) face.play("sleeping");
  else if (face.name === "idle" && now > nextGlance) { face.play("look_around", 1); nextGlance = now + 12000 + Math.random() * 15000; }
}
function touch() {
  lastTouch = performance.now();
  if (face.name === "sleeping") face.play("surprised", 1, input.value ? "listening" : "idle");
}
addEventListener("pointerdown", touch);

// ---------- speech bubble: reveals text at talking pace so the mouth matches ----------
let aloud = null, bubble = null, queue = "", pause = 0, budget = 0, onSpoken = null;
function speak(ms) {
  if (!bubble || aloud) return;
  if ((pause -= ms) > 0) return;
  if (!queue) { if (onSpoken) { const f = onSpoken; onSpoken = null; f(); } else if (bubble.textContent) face.hushed = true; return; }
  face.play("talk"); face.hushed = false;
  budget += (ms / 1000) * Math.max(45, queue.length * 0.6); // catch up on long replies
  while (budget >= 1 && queue) {
    const ch = String.fromCodePoint(queue.codePointAt(0));
    queue = queue.slice(ch.length); budget -= 1;
    const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    bubble.append(ch);
    if (stick) log.scrollTop = log.scrollHeight;
    if (/[.!?]/.test(ch) && /^\s/.test(queue)) { pause = 220; budget = 0; face.hushed = true; break; }
  }
}
let then = performance.now();
function loop(now) {
  const ms = Math.min(now - then, 250); then = now;
  speak(ms); voice.lips(now); face.tick(ms); resting(now);
  requestAnimationFrame(loop);
}

function say(who, text = "") {
  const el = document.createElement("div");
  el.className = `msg ${who}`; el.textContent = text;
  log.append(el); log.scrollTop = log.scrollHeight;
  return el;
}

// ---------- voice ----------
const voice = createVoice({
  button: $("voice"), tags,
  setMouth(frame) { if (face.name !== "talk") face.play("talk"); face.shape = frame; face.draw(); },
  show(text) {
    const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    bubble ??= say("john"); bubble.append(text);
    if (stick) log.scrollTop = log.scrollHeight;
  },
  complain(text) { say("john oops", text); if (!busy) face.play("error", 2); },
});

// ---------- permission cards ----------
const cards = new Map();
function part(tag, cls, text) { const el = document.createElement(tag); el.className = cls; el.textContent = text; return el; }
function showCard(ask, c, allowed) {
  const el = part("div", "card", ""), title = part("h2", "", c.title);
  title.id = `t-${ask}`; el.setAttribute("role", "group"); el.setAttribute("aria-labelledby", title.id);
  el.append(title, part("pre", "", c.detail));
  if (c.before) el.append(part("p", "", "Now:"), part("pre", "before", c.before));
  if (c.after !== undefined) el.append(part("p", "", c.before ? "After:" : "Contents:"), part("pre", "after", c.after || "(nothing)"));
  if (c.warning) el.append(part("p", "warn", c.warning));
  const row = part("div", "row", "");
  for (const [text, allow] of [["Allow", true], ["Deny", false]]) {
    const b = part("button", allow ? "allow" : "", text); b.type = "button";
    b.onclick = async () => {
      row.querySelectorAll("button").forEach((x) => (x.disabled = true));
      const ok = await fetch("/api/permission", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ask, allow }) }).then((r) => r.ok, () => false);
      if (!ok) settle(ask, null);
    };
    row.append(b);
  }
  el.append(row); cards.set(ask, { el, row }); log.append(el);
  if (allowed !== undefined) return settle(ask, allowed); // from a saved chat
  document.title = "John needs your OK"; log.scrollTop = log.scrollHeight;
}
function settle(ask, allowed) {
  const c = cards.get(ask); if (!c) return;
  cards.delete(ask); if (!cards.size) document.title = "John";
  c.el.classList.add("settled");
  c.row.replaceChildren(part("strong", "", allowed === null ? "This request has expired" : allowed ? "Allowed" : "Denied"));
}

// ---------- conversation ----------
const MOODS = { happy: ["happy", 3], wink: ["wink", 1], confused: ["confused", 2], surprised: ["surprised", 1], sad: ["error", 2] };
let id = crypto.randomUUID(), controller = null;
const getReady = () => fetch("/api/ready", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) }).catch(() => {});

async function ask(text) {
  busy = true; sendBtn.disabled = true; voice.wake();
  say("me", text);
  face.play("thinking");
  const mine = (controller = new AbortController());
  let mood = "neutral", failed = null, ended = false, unsaved = "";
  aloud = voice.on ? voice.reply(mine.signal) : null;
  try {
    const res = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, text }), signal: mine.signal });
    if (!res.ok) throw new Error(res.status === 409 ? "Hold on, I'm still on the last one." : `My server returned an error (${res.status}).`);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    for (let rest = ""; ; ) {
      const { value, done } = await reader.read();
      if (done) break;
      const lines = (rest + value).split("\n"); rest = lines.pop();
      for (const line of lines) {
        const m = JSON.parse(line);
        if (m.mood) mood = m.mood;
        if (m.note || m.ask) {
          // Finish what he's saying first, so cards and notes land in the right order.
          if (aloud) await aloud.end(); else if (bubble) await new Promise((r) => (onSpoken = r));
          if (mine.signal.aborted) return;
          bubble = null; aloud = voice.on ? voice.reply(mine.signal) : null;
          if (m.ask) { showCard(m.ask, m.card); face.play("listening"); }
          else { say("note", m.note); face.play("thinking"); }
        }
        if (m.settled) { settle(m.settled, m.allowed); face.play("thinking"); }
        if (m.text?.trim() || (m.text && (bubble || aloud))) { if (aloud) aloud.add(m.text); else { bubble ??= say("john"); queue += m.text; } }
        if (m.error) failed = m.error;
        if (m.done) ended = true;
        if (m.unsaved) unsaved = m.unsaved;
      }
    }
    if (!ended && !failed) failed = "I lost my connection halfway through that.";
  } catch (err) {
    if (mine.signal.aborted) return;
    failed = err instanceof TypeError ? "I can't reach my server. Is npm start still running?" : err.message;
  }
  if (aloud) await aloud.end();
  else if (bubble) await new Promise((r) => (onSpoken = r));
  if (mine.signal.aborted) return;
  bubble = aloud = null;
  if (failed) { say("john oops", failed); face.play("error"); }
  else {
    const [name, loops] = MOODS[mood] ?? ["idle"];
    face.play(name, loops);
  }
  if (unsaved) say("john oops", `I couldn't save this chat, so it may be lost when you close me. ${unsaved}`);
  busy = false; sendBtn.disabled = false; lastTouch = performance.now(); input.focus();
}

// ---------- saved chats ----------
const post = (url, body) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => { if (!r.ok) throw new Error(`My server returned an error (${r.status}).`); return r.json(); });
function clear(next) {
  controller?.abort(); voice.quiet(); aloud = null; cards.clear(); document.title = "John";
  id = next; bubble = null; queue = ""; onSpoken = null; busy = false; sendBtn.disabled = false;
  log.replaceChildren(); getReady();
}
async function reopen(which) {
  const { items } = await post("/api/chats", { id: which });
  clear(which);
  log.ariaLive = "off"; // don't read the whole chat out to screen readers
  items.forEach((i, n) => {
    if (i.card) showCard(`old-${n}`, i.card, i.allowed);
    else if (i.me !== undefined) say("me", i.me);
    else if (i.note) say("note", i.note);
    else if (i.oops) say("john oops", i.oops);
    else say("john", i.john.trim());
  });
  log.scrollTop = log.scrollHeight;
  setTimeout(() => (log.ariaLive = "polite"), 500);
}
const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
$("past").onclick = async () => {
  let chats;
  try { chats = await post("/api/chats", {}); } catch (e) { return void say("john oops", e.message); }
  $("chats-list").replaceChildren(...chats.map((c) => {
    const b = part("button", "", ""); b.type = "button"; b.append(part("strong", "", c.title), part("span", "", when.format(new Date(c.updated))));
    if (c.id === id) b.setAttribute("aria-current", "true");
    b.onclick = async () => {
      $("chats").close();
      if (c.id !== id) try { await reopen(c.id); face.play("wink", 1); } catch (e) { say("john oops", `I couldn't open that chat. ${e.message}`); }
      input.focus();
    };
    return b;
  }), ...(chats.length ? [] : [part("p", "", "Nothing saved yet. Chats appear here once you've said something.")]));
  $("chats").showModal();
};
$("chats-close").onclick = () => $("chats").close();
$("chats").onclick = (e) => { if (e.target === $("chats")) $("chats").close(); }; // click outside

function grow() { input.style.height = "auto"; input.style.height = `${input.scrollHeight + 8}px`; }
input.addEventListener("input", () => {
  touch(); grow();
  if (!busy && face.name !== "surprised") face.play(input.value ? "listening" : "idle");
});
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("form").requestSubmit(); }
});
$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text || busy) return;
  input.value = ""; grow(); ask(text);
});
$("fresh").onclick = () => {
  clear(crypto.randomUUID()); say("john", "Fresh start. What have you got?"); face.play("wink", 1); input.focus();
};
for (const name of Object.keys(tags)) {
  const b = document.createElement("button");
  b.type = "button"; b.textContent = name.replace("_", " ");
  b.onclick = () => { if (!busy) face.play(name, 3); };
  $("faces").append(b);
}

// Carry on where you left off.
sendBtn.disabled = busy = true;
let last = null, trouble = "";
try { [last] = await post("/api/chats", {}); if (last) await reopen(last.id); } catch (e) { last = null; trouble = e.message; }
if (!last) { getReady(); say("john", "Hey. I'm John. What do you need?"); }
if (trouble) say("john oops", `I couldn't open your last chat. It's still in Chats. ${trouble}`);
sendBtn.disabled = busy = false;
face.play("wink", 1);
requestAnimationFrame(loop);
