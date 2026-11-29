// The MCP end to end: a real qr script, a real throwaway system of references, the server and a client joined in memory.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Registry } from "./registry.js";
import { registerQuickRead } from "./tools.js";

const QR = fileURLToPath(new URL("../../qr", import.meta.url));
const HAVE = fs.existsSync(QR) && spawnSync("python3", ["--version"]).status === 0;
const SENTENCE = "A second sentence stands alone here.";
const EXPECTED = [
  "register_folder", "unregister_folder", "list_folders", "read", "verify", "trace", "qr_init",
  "qr_whoami", "qr_code_list", "qr_code_add", "qr_code_repath", "qr_doc_rename", "list_recent_trashbin_logs", "restore_from_trashbin", "qr_var_list", "qr_var_set",
  "qr_source_list", "qr_source_add", "qr_extract_add", "qr_extract_rm", "qr_extract_status", "qr_extract_list", "qr_workhash_ensure",
  "qr_coordinator_list", "qr_coordinator_add", "qr_coordinator_rm", "qr_traces", "qr_check", "qr_audit", "qr_systems",
].sort();

describe.skipIf(!HAVE)("the system-of-references MCP", () => {
  let root: string, sys: string, saved: Record<string, string | undefined>, ref: string;
  const keys = ["QR_SCRIPT", "QR_MCP_HOME", "QR_SUBSCRIPTIONS", "QR_MCP_SESSION", "QR_MCP_READONLY", "QR_SYSTEM"];
  const cli = (...args: string[]) => execFileSync(QR, args, { encoding: "utf8", env: { ...process.env, QR_SOURCE: "system", QR_SYSTEM: sys }, cwd: root });
  async function connect(): Promise<{ call: (name: string, args?: Record<string, unknown>) => Promise<{ isError: boolean; text: string }>; names: () => Promise<string[]>; close: () => Promise<void> }> {
    const server = new McpServer({ name: "t", version: "0" }), reg = new Registry(path.join(root, `registry-${Math.random().toString(36).slice(2)}.sqlite`));
    registerQuickRead(server, reg);
    const [a, b] = InMemoryTransport.createLinkedPair(), client = new Client({ name: "c", version: "0" });
    await Promise.all([server.connect(b), client.connect(a)]);
    return {
      call: async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); return { isError: Boolean(r.isError), text: (r.content as { text: string }[])[0]!.text }; },
      names: async () => (await client.listTools()).tools.map((t) => t.name).sort(),
      close: async () => { await client.close(); await server.close(); reg.close(); },
    };
  }

  beforeAll(() => {
    saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sor-mcp-")));
    Object.assign(process.env, { QR_SCRIPT: QR, QR_MCP_HOME: path.join(root, "home"), QR_SUBSCRIPTIONS: path.join(root, "subs"), QR_MCP_SESSION: "session-test-0001" }); delete process.env.QR_MCP_READONLY;
    sys = path.join(root, "system");
    const original = path.join(root, "doc.txt");
    fs.writeFileSync(original, `The quick brown fox jumps over the lazy dog. ${SENTENCE}\nline two of the file\nline three of the file\n`);
    cli("init", "--coordinators", "lead"); cli("doc", "add", "d1", original, "--as", "lead");
    cli("extract", "add", "d1", "--text", SENTENCE, "--uuid", "11111111-2222-4333-8444-555555555555", "--note", "n", "--as", "lead");
    ref = "d1~11111111-2222-4333-8444-555555555555";
  }, 60_000);
  afterAll(() => { for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } fs.rmSync(root, { recursive: true, force: true }); });

  it("offers exactly the agreed tools: the commands the qr script has, and nothing for a host product", async () => {
    const c = await connect(); expect(await c.names()).toEqual(EXPECTED); await c.close();
  });

  it("registers a system, reads a passage through the index, verifies words, and traces both", async () => {
    const c = await connect();
    expect((await c.call("register_folder", { folder_path: sys })).isError).toBe(false);
    expect((await c.call("list_folders")).text).toContain(sys);
    const read = await c.call("read", { ref }); expect(read.isError).toBe(false); expect(read.text).toContain(SENTENCE);
    expect(JSON.parse((await c.call("verify", { ref, quote: "second sentence" })).text)).toMatchObject({ ok: true });
    expect(JSON.parse((await c.call("verify", { ref, quote: "words the passage never said" })).text)).toMatchObject({ ok: false });
    const trace = JSON.parse((await c.call("trace", { ref })).text).trace as { label: string; session: string; ok: boolean }[];
    expect(trace.map((t) => [t.label, t.ok])).toEqual([["VERIFY", false], ["VERIFY", true], ["READ", true]]);
    expect(trace.every((t) => t.session === "session-test-0001")).toBe(true);
    await c.close();
  });

  it("every qr command is a tool: listings are paged, a write is recorded under the first coordinator, a refusal is passed on in words", async () => {
    const c = await connect(); await c.call("register_folder", { folder_path: sys });
    expect((await c.call("qr_extract_list", { system: sys, doc: "d1" })).text).toContain("d1~11111111-2222-4333-8444-555555555555");
    expect((await c.call("qr_coordinator_list", { system: sys })).text).toContain("lead");
    expect((await c.call("qr_var_set", { system: sys, name: "HEADING", value: "Intro" })).isError).toBe(false);
    expect((await c.call("qr_var_list", { system: sys })).text).toContain("HEADING");
    const dup = await c.call("qr_extract_add", { system: sys, doc: "d1", text: SENTENCE });
    expect(dup.isError).toBe(true); expect(dup.text).toMatch(/ALREADY REGISTERED|rejected/);
    const none = await c.call("qr_extract_add", { system: sys, doc: "d1", text: "words that are absent from the document" });
    expect(none.isError).toBe(true); expect(none.text).toMatch(/^rejected: NOT FOUND/);
    expect((await c.call("qr_audit", { system: sys })).text).toContain("0 problems");
    await c.close();
  });

  it("a folder that holds a qr copy is refused, and read-only mode refuses every write", async () => {
    const c = await connect();
    const copy = path.join(root, "copy-system"); fs.mkdirSync(copy); fs.writeFileSync(path.join(copy, "refs.sqlite"), ""); fs.writeFileSync(path.join(copy, "qr"), "#!/bin/sh\n", { mode: 0o755 });
    const r = await c.call("register_folder", { folder_path: copy }); expect(r.isError).toBe(true); expect(r.text).toMatch(/holds a copy of qr/);
    await c.close();
    process.env.QR_MCP_READONLY = "1";
    try { const ro = await connect(); await ro.call("register_folder", { folder_path: sys }); const w = await ro.call("qr_var_set", { system: sys, name: "X", value: "y" }); expect(w.isError).toBe(true); expect(w.text).toMatch(/read-only/); await ro.close(); }
    finally { delete process.env.QR_MCP_READONLY; }
  });
});
