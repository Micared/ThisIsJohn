// Talks to Claude through the Claude Code installed on this computer, using its own sign-in
// (so replies count against your Claude plan). One quiet process per conversation; John never
// sees or stores the login.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { SETTINGS, TOOLS, judge } from "./access.js";

const CWD = path.join(os.tmpdir(), "john-assistant"); // empty folder: no project files or CLAUDE.md
// Apps opened from a shortcut may not see the same PATH as a terminal, so look in the usual place first.
const HOME = path.join(os.homedir(), ".local", "bin", process.platform === "win32" ? "claude.exe" : "claude");
const CLAUDE = () => process.env.CLAUDE_PATH || (existsSync(HOME) ? HOME : "claude");
const live = new Set();
// Claude Code keeps its own full copy of each chat, and tidies it away after about a month.
const SAVED = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "projects");
const remembers = (id) => { try { return readdirSync(SAVED).some((d) => existsSync(path.join(SAVED, d, `${id}.jsonl`))); } catch { return false; } };
process.on("exit", () => live.forEach((c) => c.close()));
for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => process.exit());

export class PlanError extends Error {}

export class PlanChat {
  // id: the chat's id, also used by Claude Code. recap(): the chat so far, or "" if it is new.
  constructor({ id, recap, system, model, effort }) {
    this.id = id; this.recap = recap;
    this.args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--include-partial-messages", "--verbose",
      "--tools", TOOLS.join(","), "--permission-mode", "manual", "--permission-prompt-tool", "stdio",
      "--settings", JSON.stringify(SETTINGS), "--setting-sources", "", "--strict-mcp-config", "--safe-mode", "--disable-slash-commands", "--no-chrome",
      "--system-prompt", system, "--effort", effort, ...(model ? ["--model", model] : [])];
  }

  start() {
    mkdirSync(CWD, { recursive: true });
    const env = { ...process.env, CLAUDE_CODE_USE_POWERSHELL_TOOL: "1" };
    // Make sure this can only use the plan sign-in, never a billed API key.
    for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_PROFILE"]) delete env[k];
    const known = remembers(this.id);
    this.fresh = !known; // Claude knows nothing of this chat yet
    const child = spawn(CLAUDE(), [...this.args, known ? "--resume" : "--session-id", this.id], { cwd: CWD, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    this.child = child; live.add(this);
    let stderr = "";
    child.stderr.on("data", (d) => { stderr = (stderr + d).slice(-2000); });
    child.stdin.on("error", () => {});
    const gone = (message) => { live.delete(this); if (this.child === child) { this.child = null; this.turn?.reject(new PlanError(message)); } };
    child.on("error", (e) => gone(e.code === "ENOENT" ? "I can't find Claude Code. Install it, or set CLAUDE_PATH in .env." : e.message));
    child.on("close", () => { if (stderr) console.error(stderr.trim()); gone("Claude Code stopped unexpectedly. Try again."); });
    readline.createInterface({ input: child.stdout }).on("line", (line) => {
      let m; try { m = JSON.parse(line); } catch { return; }
      if (this.child !== child) return;
      if (m.type === "control_request") return this.permit(child, m);
      if (m.type === "control_cancel_request") return this.turn?.onCancel(m.request_id);
      if (m.type === "stream_event" && m.event.type === "message_start") this.turn?.onMessage();
      if (m.type === "stream_event" && m.event.delta?.type === "text_delta") this.turn?.onText(m.event.delta.text);
      if (m.type === "result") m.is_error ? this.turn?.reject(new PlanError(m.result || "Claude Code couldn't answer that.")) : this.turn?.resolve(m);
    });
  }

  // Claude Code asks before using a tool. Free things go straight through; the rest wait for a click.
  async permit(child, { request_id, request }) {
    const reply = (response) => { if (this.child === child) child.stdin.write(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id, response } }) + "\n"); };
    const no = (message) => reply({ behavior: "deny", message });
    if (request.subtype !== "can_use_tool" || !this.turn) return no("Not available.");
    try {
      const verdict = judge(request.tool_name, request.input, CWD);
      if (verdict.free) { this.turn.onNote(verdict.note); return reply({ behavior: "allow", updatedInput: verdict.input }); }
      const { free, ...card } = verdict;
      if (await this.turn.onAsk(request_id, card)) reply({ behavior: "allow", updatedInput: request.input });
      else no("The person clicked Deny. Don't try to do this another way. Ask what they'd like instead.");
    } catch (e) { console.error(e); no("That couldn't be checked, so it was refused."); }
  }

  async ask(text, on) {
    if (!this.child) this.start();
    const before = this.fresh ? this.recap() : ""; this.fresh = false;
    try {
      return await new Promise((resolve, reject) => {
        this.turn = { resolve, reject, ...on };
        this.child.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: [before, text].filter(Boolean).map((t) => ({ type: "text", text: t })) } }) + "\n");
      });
    } finally { this.turn = null; }
  }

  close() { const c = this.child; this.child = null; live.delete(this); this.turn?.reject(new PlanError("cancelled"));
    if (!c?.pid) return;
    // Take any command that is still running down with it.
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(c.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    else c.kill();
  }
}
