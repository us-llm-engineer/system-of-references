// The MCP's own tools, and the registration of the whole surface.
//   register_folder / unregister_folder / list_folders   the registry: where the systems are, their ids, who registered them
//   read / verify                                         qr read / qr verify of DOC~UUID, in the system that holds it; attributed to the calling session and logged
//   trace                                                 the last 10 touches of a passage
// and one tool per qr command (qrcommands.ts).
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { UserError } from "./errors.js";
import { callingSession, execQr } from "./qr.js";
import { Registry } from "./registry.js";
import { fail, ok, parseRefStrict, registerQrCommands, routeRef } from "./qrcommands.js";

export const parseRef = (ref: string): { doc: string; uuid: string } => { const { doc, uuid } = parseRefStrict(ref); return { doc, uuid }; };

/** qr read of DOC~UUID in the system that holds it; recorded against the calling session. */
export function readRef(reg: Registry, ref: string, session: string): string {
  const { doc, uuid } = parseRef(ref), f = routeRef(reg, `${doc}~${uuid}`), r = execQr(f, ["read", `${doc}~${uuid}`]);
  reg.record({ folder_key: f.key, session, doc, uuid, label: "READ", ok: r.code === 0 });
  if (r.code !== 0) throw new UserError(r.err.trim() || `qr read failed (exit ${r.code})`);
  return r.out;
}

/** qr verify: recorded (VERIFY), and never the exact read. */
export function verifyRef(reg: Registry, ref: string, quote: string, session: string): { ok: boolean; answer: string } {
  const { doc, uuid } = parseRef(ref), f = routeRef(reg, `${doc}~${uuid}`), r = execQr(f, ["verify", `${doc}~${uuid}`, quote]);
  reg.record({ folder_key: f.key, session, doc, uuid, label: "VERIFY", ok: r.code === 0 });
  return { ok: r.code === 0, answer: (r.out || r.err).trim() };
}

export function registerQuickRead(server: McpServer, reg: Registry, session: () => string | null = callingSession): void {
  const tool = (name: string, description: string, shape: z.ZodRawShape, fn: (a: any) => unknown) => {
    server.registerTool(name, { description, inputSchema: shape }, async (a: any) => {
      try { return ok(await fn(a)); } catch (e) { return e instanceof UserError ? fail(e.message) : e instanceof z.ZodError ? fail("bad input: " + e.issues.map((i) => i.message).join("; ")) : fail("internal error: " + (e as Error).message); }
    });
  };
  const who = () => session() ?? "unknown";

  tool("register_folder", "Register a system of references (a folder with a refs.sqlite; qr_init creates one). The MCP records its path, its id and that the calling session registered it.",
    { folder_path: z.string().min(1).max(500) }, (a) => reg.registerFolder(a.folder_path, who()));
  tool("unregister_folder", "Take a folder out of the registry (its id or path).", { folder: z.string().min(1).max(500) }, (a) => ({ removed: reg.unregisterFolder(a.folder, who()) }));
  tool("list_folders", "Every system of references this MCP knows: the registered ones and those of the global index (path, id, who registered it and when).", {}, () => ({ folders: reg.known() }));
  tool("read", "Read DOC~UUID: runs the exact read (qr read) in the system that holds it and returns the passage. The read is attributed to the calling session and logged (label READ).",
    { ref: z.string().min(3).max(300) }, (a) => readRef(reg, a.ref, who()));
  tool("verify", "Check that exact words occur in DOC~UUID (qr verify). A verify is recorded (label VERIFY) but it is not the exact read.",
    { ref: z.string().min(3).max(300), quote: z.string().min(1).max(2000) }, (a) => verifyRef(reg, a.ref, a.quote, who()));
  tool("trace", "The last 10 touches of DOC~UUID through this MCP: when, which session, which label, whether it passed (newest first).", { ref: z.string().min(3).max(300) }, (a) => { const { doc, uuid } = parseRef(a.ref); return { trace: reg.trace(doc, uuid) }; });
  registerQrCommands(server, reg, session);
}
