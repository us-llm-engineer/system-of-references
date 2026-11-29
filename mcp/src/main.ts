// The MCP over stdio: node dist/main.js   (QR_MCP_HOME moves the registry; QR_SCRIPT names the qr script)
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Registry } from "./registry.js";
import { registerQuickRead } from "./tools.js";

async function main(): Promise<void> {
  const reg = new Registry(), server = new McpServer({ name: "system-of-references", version: "0.1.0" });
  registerQuickRead(server, reg);
  await server.connect(new StdioServerTransport());
  const stop = (): void => { reg.close(); process.exit(0); };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
}
main().catch((e) => { console.error((e as Error).message); process.exit(1); });
