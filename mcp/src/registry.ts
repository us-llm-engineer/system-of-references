// The MCP's own persistence: ONE sqlite file (<QR_MCP_HOME>/mcp/registry.sqlite; QR_MCP_HOME defaults to ~/.config/system-of-references, the same home the qr script uses) that records
//   * folder    every system of references registered through the MCP: its path, its id (the first 16 hex characters of the sha256 of the real path, the key qr uses too) and who registered it;
//   * read_log  every read, verify or refused attempt made through the MCP: which session, which reference, which label, the result.
// The systems themselves hold their own data (refs.sqlite, reads.sqlite, sources/); this file never copies a reference.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { UserError } from "./errors.js";

export const LABELS = ["READ", "VERIFY", "WRITE", "REGISTER", "UNREGISTER"] as const;
export type Label = (typeof LABELS)[number];
export const mcpHome = (): string => process.env.QR_MCP_HOME || path.join(os.homedir(), ".config", "system-of-references");
export const registryFile = (): string => path.join(mcpHome(), "mcp", "registry.sqlite");
export const folderKey = (dir: string): string => crypto.createHash("sha256").update(fs.realpathSync(dir)).digest("hex").slice(0, 16);

export interface FolderRow { key: string; path: string; registered_by: string; registered_at: string }

/** The systems of the global index (<QR_SUBSCRIPTIONS or <home>/subscriptions>/systems.sqlite, written by qr itself), read only, as FolderRows. Never throws: no index means no systems. */
export function indexedSystems(): FolderRow[] {
  const file = path.join(process.env.QR_SUBSCRIPTIONS || path.join(mcpHome(), "subscriptions"), "systems.sqlite");
  if (!fs.existsSync(file)) return [];
  let db: Database.Database | undefined;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    const rows = db.prepare("SELECT key, qr_dir, registered_at FROM system ORDER BY registered_at, key").all() as { key: string; qr_dir: string; registered_at: string }[];
    return rows.filter((r) => fs.existsSync(path.join(r.qr_dir, "refs.sqlite"))).map((r) => ({ key: r.key, path: r.qr_dir, registered_by: "index", registered_at: r.registered_at }));
  } catch { return []; } finally { try { db?.close(); } catch { /* closed */ } }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS folder (key TEXT PRIMARY KEY CHECK (length(key) = 16), path TEXT NOT NULL UNIQUE, registered_by TEXT NOT NULL, registered_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS read_log (id INTEGER PRIMARY KEY, folder_key TEXT, session TEXT, doc TEXT, uuid TEXT, label TEXT NOT NULL, ok INTEGER NOT NULL, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS read_log_ref ON read_log (doc, uuid, id);
`;
const now = (): string => new Date().toISOString();

export class Registry {
  readonly db: Database.Database;
  constructor(file: string = registryFile()) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new Database(file); this.db.pragma("journal_mode = WAL"); this.db.pragma("busy_timeout = 5000"); this.db.pragma("foreign_keys = ON"); this.db.exec(SCHEMA);
  }
  close(): void { this.db.close(); }

  /** Register a system of references (a folder that holds its refs.sqlite): recorded with its id and who registered it; registering again is the same row. A folder that holds a qr copy is refused. */
  registerFolder(dir: string, session: string): FolderRow {
    const real = (() => { try { return fs.realpathSync(dir); } catch { throw new UserError(`${dir} is not a folder`); } })();
    if (!fs.existsSync(path.join(real, "refs.sqlite"))) throw new UserError(`${real} is not a system of references: it needs a refs.sqlite (qr_init creates one)`);
    if (fs.existsSync(path.join(real, "qr"))) throw new UserError(`${real} holds a copy of qr: a system folder is data only, and every system runs the one qr. Remove ${path.join(real, "qr")} first.`);
    const key = folderKey(real), existing = this.db.prepare("SELECT * FROM folder WHERE key = ?").get(key) as FolderRow | undefined;
    if (existing) return existing;
    this.db.prepare("INSERT INTO folder (key, path, registered_by, registered_at) VALUES (?, ?, ?, ?)").run(key, real, session, now());
    this.record({ folder_key: key, label: "REGISTER", session, ok: true });
    return this.db.prepare("SELECT * FROM folder WHERE key = ?").get(key) as FolderRow;
  }
  unregisterFolder(ref: string, session: string): boolean {
    const row = this.folder(ref); if (!row) return false;
    this.db.prepare("DELETE FROM folder WHERE key = ?").run(row.key); this.record({ folder_key: row.key, label: "UNREGISTER", session, ok: true }); return true;
  }
  folders(): FolderRow[] { return this.db.prepare("SELECT * FROM folder ORDER BY registered_at, key").all() as FolderRow[]; }
  /** Every system this MCP can run: the folders registered here, then every system of the global index. */
  known(): FolderRow[] {
    const seen = new Set<string>(); const out: FolderRow[] = [];
    for (const f of this.folders()) { seen.add(f.key); out.push(f); }
    for (const s of indexedSystems()) if (!seen.has(s.key)) { seen.add(s.key); out.push(s); }
    return out;
  }
  /** A folder by its id, its path, or a path inside it. */
  folder(ref: string): FolderRow | undefined {
    const byKey = this.db.prepare("SELECT * FROM folder WHERE key = ?").get(ref) as FolderRow | undefined; if (byKey) return byKey;
    const abs = path.resolve(ref);
    return this.folders().find((f) => abs === f.path || abs.startsWith(f.path + path.sep));
  }
  record(entry: { folder_key?: string | null; session?: string | null; doc?: string | null; uuid?: string | null; label: Label; ok: boolean }): number {
    const r = this.db.prepare("INSERT INTO read_log (folder_key, session, doc, uuid, label, ok, at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(entry.folder_key ?? null, entry.session ?? null, entry.doc ?? null, entry.uuid ?? null, entry.label, entry.ok ? 1 : 0, now());
    return Number(r.lastInsertRowid);
  }
  /** The last 10 touches of a passage: newest first. */
  trace(doc: string, uuid: string, limit = 10): { at: string; session: string | null; label: string; ok: boolean }[] {
    return (this.db.prepare("SELECT at, session, label, ok FROM read_log WHERE doc = ? AND uuid LIKE ? ORDER BY id DESC LIMIT ?").all(doc, uuid.toLowerCase() + "%", limit) as { at: string; session: string | null; label: string; ok: number }[]).map((r) => ({ ...r, ok: r.ok === 1 }));
  }
}
