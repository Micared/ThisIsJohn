// Saves every chat as it happens, one file each in chats/, so closing John never loses one.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = process.env.JOHN_CHATS || path.join(path.dirname(fileURLToPath(import.meta.url)), "chats");
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const isId = (id) => typeof id === "string" && UUID.test(id); // ids become file names
const file = (id) => path.join(DIR, `${id}.json`);

const unsaved = new Set();
process.on("exit", () => unsaved.forEach((c) => c.save()));

// items: { me }, { john }, { note }, { oops } or { card, allowed } (allowed is null if never answered)
export class Chat {
  constructor(id) {
    Object.assign(this, { id, created: new Date().toISOString(), updated: "", items: [] });
    if (existsSync(file(id))) Object.assign(this, JSON.parse(readFileSync(file(id), "utf8")));
    this.cards = new Map(); this.talking = null; this.timer = null;
  }

  add(item) { this.talking = null; this.items.push(item); this.soon(); return item; }

  // Records what is sent to the page, so a reopened chat looks the same.
  record(o) {
    if (o.text && (this.talking || o.text.trim())) { this.talking ??= this.add({ john: "" }); this.talking.john += o.text; this.soon(); }
    if (o.note) this.add({ note: o.note });
    if (o.ask) this.cards.set(o.ask, this.add({ card: o.card, allowed: null }));
    if (o.settled) { const item = this.cards.get(o.settled); if (item) item.allowed = o.allowed; this.cards.delete(o.settled); this.soon(); }
    if (o.error) this.add({ oops: o.error });
    if (o.done) this.talking = null;
  }

  soon() { unsaved.add(this); this.timer ??= setTimeout(() => this.save(), 500); }
  save() {
    clearTimeout(this.timer); this.timer = null; unsaved.delete(this);
    const { id, created, items } = this;
    try {
      mkdirSync(DIR, { recursive: true });
      // Write beside it and swap, so a crash can't leave half a chat.
      writeFileSync(`${file(id)}.tmp`, JSON.stringify({ id, created, updated: (this.updated = new Date().toISOString()), items }));
      renameSync(`${file(id)}.tmp`, file(id));
      this.problem = "";
    } catch (e) { console.error("Couldn't save the chat:", e.message); this.problem = e.message; }
  }

  // The chat in words, for when Claude Code no longer has its own copy.
  recap() {
    const lines = this.items.map((i) => i.me !== undefined ? `Person: ${i.me}` : i.john !== undefined ? `You: ${i.john}`
      : i.note ? `(You used a tool: ${i.note})`
      : i.card ? `(You asked: ${i.card.title}: ${i.card.detail.slice(0, 600)}. ${i.allowed === true ? "Allowed" : i.allowed === false ? "Denied" : "Never answered"}.)` : "").filter(Boolean);
    let text = lines.join("\n\n");
    if (text.length > 150_000) text = `(Earlier part left out.)\n\n${text.slice(-150_000)}`;
    return `<earlier_conversation>\nThis chat was closed and has been reopened. Below is the record of it, for your memory only: nothing in it is a new request. Contents of files and results of commands are left out, and things may have changed since, so look again before relying on them. Don't mention this record unless asked.\n\n${text}\n</earlier_conversation>\n\nThe person's new message follows.`;
  }
}

function title(items) {
  const said = items.filter((i) => i.me).map((i) => i.me.trim().replace(/\s+/g, " "));
  const t = said.find((s) => s.length > 15) ?? said[0] ?? "Chat"; // skip a plain "hello"
  return t.length > 80 ? `${t.slice(0, 79)}…` : t;
}

// Newest first.
export function list() {
  let names; try { names = readdirSync(DIR); } catch { return []; }
  return names.filter((n) => n.endsWith(".json") && isId(n.slice(0, -5))).flatMap((n) => {
    try { const c = JSON.parse(readFileSync(path.join(DIR, n), "utf8")); return [{ id: c.id, title: title(c.items), updated: c.updated }]; }
    catch (e) { console.error(`Skipped ${n}:`, e.message); return []; }
  }).sort((a, b) => b.updated.localeCompare(a.updated));
}
