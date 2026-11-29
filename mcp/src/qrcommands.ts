// One tool per `qr` command. Routing: a DOC~UUID resolves through the global index (`qr systems resolve-ref`); other tools name the system with `system`
// (its 16-character key or its path). A write is recorded under a coordinator name: QR_MCP_COORDINATOR when set, otherwise the first name `qr coordinator list` prints.
// QR_MCP_READONLY=1 refuses every write. Nothing here reads a reference's text except through the commands the qr script itself runs.
import path from "node:path";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { UserError } from "./errors.js";
import { execQr } from "./qr.js";
import { Registry, type FolderRow } from "./registry.js";

type Result = { content: { type: "text"; text: string }[]; isError?: boolean };
export const ok = (data: unknown): Result => ({ content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }] });
export const fail = (m: string): Result => ({ content: [{ type: "text", text: m }], isError: true });
const REF = /^([^~\s]+)~([0-9a-fA-F-]{8,36})$/;
const KEY = /^[0-9a-f]{16}$/;

export function parseRefStrict(ref: string): { doc: string; uuid: string; text: string } {
  const t = ref.trim().replace(/^`|`$/g, ""); const m = REF.exec(t);
  if (!m) throw new UserError("a reference looks like DOC~UUID (the UUID may be cut to 8 or more characters)");
  return { doc: m[1]!, uuid: m[2]!.toLowerCase(), text: t };
}

/** The folder that holds DOC~UUID, asked of the global index (`qr systems resolve-ref`): exactly one system or a refusal. */
export function routeRef(reg: Registry, ref: string): FolderRow {
  const { text } = parseRefStrict(ref);
  const any = reg.known()[0];
  if (!any) throw new UserError("no system of references is registered (register_folder first)");
  const r = execQr(any, ["systems", "resolve-ref", text]);
  if (r.code === 3) throw new UserError(`no system of references holds ${text}`);
  if (r.code === 4) throw new UserError(`${text} is held by more than one system: ${(r.err || r.out).trim()}`);
  if (r.code !== 0) throw new UserError((r.err || r.out).trim() || `resolve-ref failed (exit ${r.code})`);
  const held = r.out.trim();   // the system folder
  const f = reg.known().find((x) => x.path === held);
  if (!f) throw new UserError(`${text} is held by ${held}, which is not registered: register_folder its folder first`);
  return f;
}

/** The folder named by `system` (a key or a path), or by a DOC~UUID through the index. */
export function systemFolder(reg: Registry, system?: string, ref?: string): FolderRow {
  if (ref) return routeRef(reg, ref);
  if (!system) throw new UserError("name the system: `system` (its 16-character key or its path), or a DOC~UUID as `ref`");
  const known = reg.known();
  const f = KEY.test(system) ? known.find((x) => x.key === system)
    : (reg.folder(system) ?? known.find((x) => system === x.path || path.resolve(system).startsWith(x.path + path.sep)));
  if (!f) throw new UserError(`${system} is not a registered system of references (register_folder first)`);
  return f;
}

/** The coordinator name a write is recorded under (qr --as NAME). */
export function coordinatorFor(folder: FolderRow): string {
  if (process.env.QR_MCP_COORDINATOR) return process.env.QR_MCP_COORDINATOR;
  const list = execQr(folder, ["coordinator", "list"]);
  const first = list.out.split("\n").map((l) => l.split("\t")[0]!.trim()).filter(Boolean)[0];
  if (!first) throw new UserError(`${folder.path} lists no coordinator name, so a write cannot be recorded: ${(list.err || list.out).trim() || "the coordinator list is empty"}`);
  return first;
}

interface Spec {
  name: string;
  description: string;
  shape: z.ZodRawShape;
  write: boolean | ((a: any) => boolean);
  /** Build the qr arguments from the (validated) input. */
  args: (a: any) => string[];
  /** The system: `ref` routes through the index; `system` names it; `none` runs with the first known system's qr (global commands). */
  route: "ref" | "system" | "none";
  /** A listing: the output is paged here (default page of LIST_DEFAULT rows). `filterHere`: qr cannot filter this listing, so the search is applied to the rows here. */
  list?: { filterHere?: boolean };
  /** Rewrites a refusal from the script into the MCP's own words. */
  mapError?: (message: string) => string;
}

/** qr_extract_add's refusal, as the agent reads it. Matching ignores what a reader cannot see or type (Unicode spaces, dash and quote variants, zero-width characters, wiki markers such as [edit] or [26],
 *  and formulas: leave them out, write [math], or give their TeX); qr says where the words part from the source, and that detail is passed on. A command failure with no error text is never shown as an empty reason. */
export function extractAddError(m: string): string {
  const none = /those words occur 0 time\(s\)/.exec(m), many = /those words occur (\d+) time\(s\)/.exec(m), dup = /this passage is already (\S+); each extraction is unique/.exec(m);
  const part = /Where they part: (.+)$/s.exec(m)?.[1]?.trim();
  if (none) return `rejected: NOT FOUND. These words do not occur in the original source. Copy them from its text; spaces, dash and quote variants, wiki markers ([edit], [26], [citation needed]) and formulas (leave them out, write [math], or give their TeX) are ignored when matching.${part ? ` Where they part: ${part}` : ""}`;
  if (many) return `rejected: DUPLICATE CONTENT. These words match ${many[1]} places in the original source; only unique content can be extracted. Take a longer passage that occurs once.`;
  if (dup) return `rejected: ALREADY REGISTERED as ${dup[1]}.`;
  if (/failed \(exit \d+\):\s*$/.test(m.trim() + " ")) return `${m.trim()} the command printed nothing and gave no error text: the passage was not printed back as found. Report this with the words you gave.`;
  return m;
}

const SYSTEM = { system: z.string().min(1).max(500).optional().describe("the system: its 16-character key or its path") };
const REFARG = { ref: z.string().min(3).max(300).describe("DOC~UUID; the system is found through the global index") };
const FIELDS = z.enum(["name", "path", "origin", "any"]).optional();
const EXFIELDS = z.enum(["note", "bash", "uuid", "author", "any"]).optional();
const PAGE = { search: z.string().max(200).optional(), limit: z.number().int().min(1).max(1000).optional(), page_num: z.number().int().min(1).optional() };
/** Only the filter goes to qr; the PAGING is done here (see pageOfLines), so a bare call can never return a whole registry and `page_num` needs no `limit`. */
const pageArgs = (a: any, field: string | undefined): string[] => {
  const out: string[] = [];
  if (a.search) { out.push("--search", a.search); if (field) out.push("--field", field); }
  return out;
};

/** Listings are small pages: a bare qr_code_list once returned 185 rows and 50,000 characters. The default page is LIST_DEFAULT rows and a page never exceeds LIST_MAX_CHARS. */
export const LIST_DEFAULT = 20, LIST_MAX_CHARS = 8000;
export function pageOfLines(out: string, o: { search?: string; limit?: number; page_num?: number; filterHere?: boolean }, maxChars: number = LIST_MAX_CHARS): string {
  const lines = out.split("\n").map((l) => l.trimEnd()).filter((l) => l.length > 0);
  const heads = lines.filter((l) => l.startsWith("#")).slice(0, 3);
  let rows = lines.filter((l) => !l.startsWith("#"));
  const needle = o.search?.toLowerCase();
  if (o.filterHere && needle) rows = rows.filter((r) => r.toLowerCase().includes(needle));
  const total = rows.length, limit = Math.max(1, Math.min(1000, Math.floor(o.limit ?? LIST_DEFAULT))), pages = Math.max(1, Math.ceil(total / limit));
  const hint = "Narrow with search (a literal substring) or lower limit.";
  if (total === 0) return `${heads.join("\n")}${heads.length ? "\n" : ""}# no rows${o.search ? ` match "${o.search}"` : ""}`;
  const p = Math.floor(o.page_num ?? 1);
  if (p < 1 || p > pages) return `# page ${p} does not exist: ${total} rows, ${pages} page${pages === 1 ? "" : "s"} of ${limit}. ${hint}`;
  const from = (p - 1) * limit, slice = rows.slice(from, from + limit);
  let body = slice.join("\n"), shown = slice.length, cut = false;
  if (body.length > maxChars) {
    const kept: string[] = []; let n = 0;
    for (const r of slice) { if (n + r.length + 1 > maxChars && kept.length > 0) break; kept.push(r.length > maxChars ? `${r.slice(0, maxChars - 1)}…` : r); n += r.length + 1; }
    body = kept.join("\n"); shown = kept.length; cut = shown < slice.length;
  }
  const next = from + shown < total ? ` Next: ${cut ? `the page was cut at ${maxChars} characters, so lower limit (now ${limit}) or ` : ""}page_num=${p + 1}${cut ? " is not enough" : ""}.` : "";
  const foot = `# rows ${from + 1}-${from + shown} of ${total}${o.search ? ` matching "${o.search}"` : ""}; page ${p} of ${pages} (${limit} per page).${next} ${hint}`;
  return `${heads.join("\n")}${heads.length ? "\n" : ""}${body}\n${foot}`;
}

const SOURCES = z.enum(["web", "arxiv", "notebooklm"]);

export const SPECS: Spec[] = [
  { name: "qr_whoami", description: "qr whoami: the Claude Code session qr sees above it.", shape: { ...SYSTEM }, write: false, route: "system", args: () => ["whoami"] },
  { name: "qr_code_list", description: "qr code list: the registered code files of a system (name, status, size, hash prefix, path), one page of 20 by default. Optional search, field, limit and page_num (page_num needs no limit). Web, arXiv and notebook sources are listed by qr_source_list.", shape: { ...SYSTEM, ...PAGE, field: FIELDS }, write: false, route: "system", list: {}, args: (a) => ["code", "list", ...pageArgs(a, a.field)] },
  { name: "qr_code_add", description: "Register a CODE SECTION: a code file (code_file_path, an absolute path to source code) and one or more line ranges, each with a comment that says what the section does. The file is registered where it is (path and hash, nothing is copied); no exact text is needed, code is structured by lines. Ranges of one file never overlap. A changed file is a new document: sections of the old version stop reading. Coordinator only.",
    shape: { ...SYSTEM, code_file_path: z.string().min(1).describe("absolute path of the code file"), ranges: z.array(z.object({ start: z.number().int().min(1), end: z.number().int().min(1), comment: z.string().min(1).max(500) })).min(1).max(20), note: z.string().max(8000).optional().describe("why the section is cited") }, write: true, route: "system",
    args: (a) => {
      for (const r of a.ranges) if (r.end < r.start) throw new UserError(`refused: range ${r.start}-${r.end} ends before it starts`);
      return ["code", "add", "--file", a.code_file_path, ...a.ranges.flatMap((r: any) => ["--lines", `${r.start}-${r.end}=${r.comment}`]), ...(a.note ? ["--note", a.note] : [])];
    } },
  { name: "qr_code_repath", description: "qr code repath: the same code file moved unchanged (its hash must match). Coordinator only.", shape: { ...SYSTEM, name: z.string().min(1), new_path: z.string().min(1) }, write: true, route: "system", args: (a) => ["code", "repath", a.name, a.new_path] },
  { name: "qr_doc_rename", description: "qr doc rename OLD NEW: rename a registered document (a web, arXiv or notebook source, or a code file). NEW is converted exactly like a source name: every run of whitespace (spaces, tabs, newlines) becomes ONE '-', for example 'Image Matching  Across' becomes 'Image-Matching-Across'; the reply says when it converted the name. The extractions keep their UUIDs and their references change from OLD~UUID to NEW~UUID, so cite the new form from now on. Nothing is renamed when NEW already exists, OLD is unknown or NEW is empty. Coordinator only.", shape: { ...SYSTEM, old: z.string().min(1), new_name: z.string().min(1) }, write: true, route: "system", args: (a) => ["doc", "rename", a.old, a.new_name] },
  { name: "list_recent_trashbin_logs", description: "The recent removals of a system of references: every extraction retired with qr_extract_rm is kept in a trashbin (its row, exact text and line ranges). Shows when, who, DOC~UUID, size, whether it was restored, and a preview. limit defaults to 20.", shape: { ...SYSTEM, limit: z.number().int().min(1).max(1000).optional() }, write: false, route: "system", args: (a) => ["trash", "list", ...(a.limit ? ["--limit", String(a.limit)] : [])] },
  { name: "restore_from_trashbin", description: "Bring a removed extraction back from the trashbin by DOC~UUID (the UUID may be cut to 8 characters). Its document must still be registered. It reads again only while the document is unchanged and its fingerprint still matches. Coordinator only.", shape: { ...SYSTEM, ref: z.string().min(3).max(300).describe("DOC~UUID of a removed extraction (see list_recent_trashbin_logs)") }, write: true, route: "system", args: (a) => ["trash", "restore", a.ref] },
  { name: "qr_var_list", description: "qr var list: the catalog variables, global or for one document.", shape: { ...SYSTEM, doc: z.string().optional() }, write: false, route: "system", args: (a) => ["var", "list", ...(a.doc ? ["--doc", a.doc] : [])] },
  { name: "qr_var_set", description: "qr var set: a catalog variable for extraction commands (global, or per document). Coordinator only.", shape: { ...SYSTEM, name: z.string().min(1), value: z.string(), doc: z.string().optional() }, write: true, route: "system", args: (a) => ["var", "set", a.name, a.value, ...(a.doc ? ["--doc", a.doc] : [])] },
  { name: "qr_source_list", description: "qr source list: the registered sources (web, arXiv or notebook snapshots), one page of 20 by default. Optional search (a literal substring of the row), limit and page_num.", shape: { ...SYSTEM, ...PAGE }, write: false, route: "system", list: { filterHere: true }, args: () => ["source", "list"] },
  { name: "qr_source_add", description: "Register a source; the script fetches it itself and keeps a hashed snapshot. kind web: a full https address on the allowlist; no file is ever accepted. kind arxiv: a paper id. kind notebooklm: <account>/<notebook id>/<position>, fetched with the notebook command-line tool. Coordinator only.",
    shape: { ...SYSTEM, kind: SOURCES, address: z.string().min(1), name: z.string().optional() }, write: true, route: "system",
    args: (a) => ["source", "add", a.kind, a.address, ...(a.name ? ["--name", a.name] : [])] },
  { name: "qr_extract_add", description: "An exact-text extraction from a registered source or document: either source (web, arxiv or notebooklm) + address, or doc (a document already registered), plus the exact words. REJECTED when the words are NOT FOUND, when they match MORE THAN ONE place (duplicate content: only unique content is extracted), or when the same passage is already registered. A web or arXiv passage may be given as its first words, then [...], then its last words: qr widens it to whole sentences. An extraction is at most 400 words; the minimum words depend on the source kind and are decided by qr. Extractions of one document never overlap. Coordinator only.",
    shape: { ...SYSTEM, source: SOURCES.optional(), address: z.string().min(1).optional(), doc: z.string().min(1).optional(), text: z.string().min(1), uuid: z.string().optional(), note: z.string().max(8000).optional() }, write: true, route: "system",
    args: (a) => {
      if (a.doc && (a.source || a.address)) throw new UserError("give either doc, or source and address, not both");
      if (!a.doc && !(a.source && a.address)) throw new UserError("give doc, or source and address");
      return ["extract", "add", ...(a.doc ? [a.doc] : [a.source, a.address]), "--text", a.text, ...(a.uuid ? ["--uuid", a.uuid] : []), ...(a.note ? ["--note", a.note] : [])];
    },
    mapError: (m) => extractAddError(m) },
  { name: "qr_extract_rm", description: "qr extract rm: retire an extraction. Coordinator only.", shape: { ...SYSTEM, doc: z.string().min(1), uuid: z.string().min(1) }, write: true, route: "system", args: (a) => ["extract", "rm", a.doc, "--uuid", a.uuid] },
  { name: "qr_extract_status", description: "qr extract status: exact, lines or legacy for one extraction.", shape: { ...SYSTEM, doc: z.string().min(1), uuid: z.string().min(1) }, write: false, route: "system", args: (a) => ["extract", "status", a.doc, "--uuid", a.uuid] },
  { name: "qr_extract_list", description: "qr extract list DOC: the extractions of one document, one page of 20 by default. Optional search, field, limit and page_num (page_num needs no limit).", shape: { ...SYSTEM, doc: z.string().min(1), ...PAGE, field: EXFIELDS }, write: false, route: "system", list: {}, args: (a) => ["extract", "list", a.doc, ...pageArgs(a, a.field)] },
  { name: "qr_workhash_ensure", description: "qr workhash ensure: the persisted work-hash of a peer (created on first use). Coordinator only.", shape: { ...SYSTEM, peer: z.string().min(1) }, write: true, route: "system", args: (a) => ["workhash", "ensure", a.peer] },
  { name: "qr_coordinator_list", description: "qr coordinator list: the writers of the system.", shape: { ...SYSTEM }, write: false, route: "system", args: () => ["coordinator", "list"] },
  { name: "qr_coordinator_add", description: "qr coordinator add: add a writer name. Coordinator only.", shape: { ...SYSTEM, name: z.string().min(1) }, write: true, route: "system", args: (a) => ["coordinator", "add", a.name] },
  { name: "qr_coordinator_rm", description: "qr coordinator rm: retire a writer name (the last one cannot be retired). Coordinator only.", shape: { ...SYSTEM, name: z.string().min(1) }, write: true, route: "system", args: (a) => ["coordinator", "rm", a.name] },
  { name: "qr_traces", description: "qr traces DOC~UUID: the line ranges and comments of a line-trace extraction (JSON).", shape: { ...REFARG }, write: false, route: "ref", args: (a) => ["traces", a.ref] },
  { name: "qr_check", description: "qr check FILE: every `DOC~UUID` \"quote\" in a derived document is re-run and checked; --strict lists claim lines that cite nothing.", shape: { ...SYSTEM, file: z.string().min(1), strict: z.boolean().optional() }, write: false, route: "system", args: (a) => ["check", a.file, ...(a.strict ? ["--strict"] : [])] },
  { name: "qr_audit", description: "qr audit: every document's hash and every extraction re-run.", shape: { ...SYSTEM }, write: false, route: "system", args: () => ["audit"] },
  { name: "qr_systems", description: "qr systems: the global index. actions: list, check, resolve_ref (ref), resolve_hash (hash), sync (dirs), discover (roots), prune, forget (dir).",
    shape: { action: z.enum(["list", "check", "resolve_ref", "resolve_hash", "sync", "discover", "prune", "forget"]), ref: z.string().optional(), hash: z.string().optional(), dirs: z.array(z.string()).optional(), dir: z.string().optional() },
    write: (a: any) => ["sync", "discover", "prune", "forget"].includes(a.action), route: "none",
    args: (a) => {
      switch (a.action) {
        case "list": case "check": case "prune": return ["systems", a.action];
        case "resolve_ref": if (!a.ref) throw new UserError("resolve_ref needs ref"); return ["systems", "resolve-ref", a.ref];
        case "resolve_hash": if (!a.hash) throw new UserError("resolve_hash needs hash"); return ["systems", "resolve-hash", a.hash];
        case "sync": return ["systems", "sync", ...(a.dirs ?? [])];
        case "discover": if (!a.dirs?.length) throw new UserError("discover needs dirs (roots)"); return ["systems", "discover", ...a.dirs];
        case "forget": if (!a.dir) throw new UserError("forget needs dir"); return ["systems", "forget", a.dir];
        default: throw new UserError("unknown systems action");
      }
    } },
];
// Document names never hold whitespace: qr converts every run of spaces, tabs and newlines in a name to ONE "-" (source add --name, doc rename NEW) and says so in its reply.
// The tool says it too, so an agent reads the rule before it names a source and cites the extractions with the name the reply shows.
const NAME_RULE = " NAME RULE: `name` is the document's name. Every run of whitespace in it (spaces, tabs, newlines) is converted to ONE '-' (for example 'Image Matching  Across' is stored as 'Image-Matching-Across'), so DOC~UUID is one word; the reply says when it converted the name. Give a short name yourself and cite the extractions with the name the reply shows.";
for (const sp of SPECS) if (sp.name === "qr_source_add") sp.description += NAME_RULE;
// An arXiv paper whose HTML page is an empty shell is read from its PDF, converted to text, by qr itself: the tool says so, so an agent never looks for a /pdf/ address.
const ARXIV_RULE = " ARXIV RULE: register a paper only as https://arxiv.org/html/<id>. If that page is an empty shell (title Untitled Document, no sections, no references and only a few thousand characters, for example a paper typeset from its own PDF pages), qr reads the paper's PDF instead and keeps its text, converted to plain text, as the snapshot; the first line of the snapshot and qr's reply say so. Keep the same /html/ address: /pdf/ and /abs/ addresses are refused, and a page that looks like a paper is never replaced. Extract from the converted text as from any source.";
for (const sp of SPECS) if (sp.name === "qr_source_add" || sp.name === "qr_extract_add") sp.description += ARXIV_RULE;

function anyFolder(reg: Registry): FolderRow {
  const f = reg.known()[0];
  if (!f) throw new UserError("no system of references is registered (register_folder first)");
  return f;
}

/** Registers every qr command as an MCP tool. `session` is the caller's session id (for the log). */
export function registerQrCommands(server: McpServer, reg: Registry, session: () => string | null): void {
  const who = () => session() ?? "unknown";
  const readonly = process.env.QR_MCP_READONLY === "1";

  for (const spec of SPECS) {
    server.registerTool(spec.name, { description: spec.description, inputSchema: spec.shape }, async (a: any) => {
      try {
        const isWrite = typeof spec.write === "function" ? spec.write(a) : spec.write;
        if (isWrite && readonly) throw new UserError("this MCP is read-only here: writes to a system of references are refused");
        const folder = spec.route === "none" ? anyFolder(reg) : systemFolder(reg, a.system, spec.route === "ref" ? a.ref : undefined);
        let args = spec.args(a);
        if (isWrite && args[0] !== "systems") args = [...args, "--as", coordinatorFor(folder)];   // `qr systems` takes no --as
        const r = execQr(folder, args);
        reg.record({ folder_key: folder.key, session: who(), label: isWrite ? "WRITE" : "READ", ok: r.code === 0 });
        if (r.code !== 0) { const m = (r.err || r.out).trim() || `qr ${args[0]} failed (exit ${r.code})`; throw new UserError(spec.mapError ? spec.mapError(m) : m); }
        if (spec.list) return ok(pageOfLines(r.out, { search: a.search, limit: a.limit, page_num: a.page_num, filterHere: spec.list.filterHere }));
        return ok(r.out.trimEnd() || "ok");
      } catch (e) {
        return fail(e instanceof UserError ? e.message : e instanceof z.ZodError ? "bad input: " + e.issues.map((i) => i.message).join("; ") : "internal error: " + (e as Error).message);
      }
    });
  }

  // qr init creates a NEW system: the one qr creates the folder (its parent must exist) and its databases; nothing is copied. The folder is then registered.
  server.registerTool("qr_init", { description: "qr init: create a NEW system of references in folder_path: qr creates the folder (its parent must exist) and its databases, then the folder is registered. Nothing is copied into it: a system folder never holds a qr.",
    inputSchema: { folder_path: z.string().min(1), coordinators: z.string().min(1).describe("comma-separated coordinator names") } },
    async (a: any) => {
      try {
        if (readonly) throw new UserError("this MCP is read-only here: init is refused");
        if (!path.isAbsolute(a.folder_path)) throw new UserError("folder_path must be an absolute path");
        const r = execQr({ path: path.resolve(a.folder_path) }, ["init", "--coordinators", a.coordinators]);
        reg.record({ folder_key: null, session: who(), label: "WRITE", ok: r.code === 0 });
        if (r.code !== 0) throw new UserError((r.err || r.out).trim() || `qr init failed (exit ${r.code})`);
        return ok(reg.registerFolder(a.folder_path, who()));
      } catch (e) {
        return fail(e instanceof UserError ? e.message : "internal error: " + (e as Error).message);
      }
    });
}
