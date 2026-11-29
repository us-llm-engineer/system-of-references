// Running the one qr script, and telling which Claude Code session is calling.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/** The one qr. QR_SCRIPT names it; otherwise the qr of this repository (next to mcp/), otherwise the first `qr` on PATH. A bare name is resolved, so a record always holds an absolute path. */
export function qrScript(): string {
  const wanted = process.env.QR_SCRIPT;
  if (wanted) return path.isAbsolute(wanted) ? wanted : resolveOnPath(wanted);
  const beside = path.resolve(here, "..", "..", "qr");
  if (fs.existsSync(beside)) return beside;
  return resolveOnPath("qr");
}
function resolveOnPath(name: string): string {
  for (const d of (process.env.PATH ?? "").split(path.delimiter)) {
    const f = path.join(d, name);
    try { if (fs.statSync(f).isFile()) { fs.accessSync(f, fs.constants.X_OK); return f; } } catch { /* not here */ }
  }
  return name;
}

/** The environment of one qr run on the system folder `dir`. QR_SOURCE stays empty so a read counts as a read of the calling session. */
export const qrEnv = (dir: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({ ...process.env, QR_SOURCE: "", ...extra, QR_SYSTEM: dir });

export interface Exec { code: number; out: string; err: string }

/** Runs the qr script with arguments (never a shell) on a system folder. */
export function execQr(folder: { path: string }, args: string[], opts: { timeoutMs?: number } = {}): Exec {
  const cwd = fs.existsSync(folder.path) ? folder.path : path.dirname(folder.path);   // `qr init` creates the folder itself
  const r = spawnSync(qrScript(), args, { cwd, encoding: "utf8", timeout: opts.timeoutMs ?? 240_000, maxBuffer: 64 * 1024 * 1024, env: qrEnv(folder.path) });
  return { code: r.status ?? 1, out: r.stdout ?? "", err: r.stderr ?? (r.error ? String(r.error.message) : "") };
}

/** The calling session: QR_MCP_SESSION when set (tests, other hosts); otherwise the Claude Code process above this one, found by its session file (<config dir>/sessions/<pid>.json), at most six parents up. */
export function callingSession(): string | null {
  if (process.env.QR_MCP_SESSION) return process.env.QR_MCP_SESSION;
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "sessions");
  let pid = process.ppid;
  for (let i = 0; i < 6 && pid > 1; i++) {
    try {
      const rec = JSON.parse(fs.readFileSync(path.join(dir, `${pid}.json`), "utf8")) as { sessionId?: string };
      if (typeof rec.sessionId === "string" && rec.sessionId) return rec.sessionId;
    } catch { /* this process is not a Claude Code session */ }
    const up = spawnSync("ps", ["-o", "ppid=", "-p", String(pid)], { encoding: "utf8" });
    const next = Number.parseInt((up.stdout ?? "").trim(), 10);
    if (!Number.isFinite(next) || next === pid) break;
    pid = next;
  }
  return null;
}
