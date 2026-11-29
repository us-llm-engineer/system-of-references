# system-of-references MCP server

An [MCP](https://modelcontextprotocol.io) server over stdio in front of the `qr` script of this repository. An agent gets one tool per `qr` command, plus a small registry of the systems it works with, so every read, verify and write goes through one door and is logged against the calling session.

It adds no rules of its own to the references. `qr` decides what a valid passage is; the server only finds the right system, runs `qr` on it and records who did what.

## Tools (29)

| Group | Tools | What they do |
|---|---|---|
| Registry | `register_folder`, `unregister_folder`, `list_folders` | Record where the systems are (path, 16-character id, who registered it). `list_folders` also shows the systems of the global index. A folder that holds a copy of `qr` is refused: a system is data only. |
| Reading | `read`, `verify`, `trace` | `read DOC~UUID` re-runs the extraction and returns the passage; `verify` checks that exact words occur in it; `trace` lists the last ten touches of a passage (time, session, label, pass or fail). `verify` is logged but is never counted as the exact read. |
| Create and inspect | `qr_init`, `qr_whoami`, `qr_audit`, `qr_check`, `qr_systems`, `qr_traces` | Make a new system, show the session `qr` sees, re-run every extraction, check the citations of a derived document, work with the global index, show the line ranges of a code section. |
| Sources and extractions | `qr_source_add`, `qr_source_list`, `qr_extract_add`, `qr_extract_list`, `qr_extract_status`, `qr_extract_rm` | Register a web, arXiv or notebook source (fetched by `qr` itself) and extract exact passages from it. A refusal is passed on in words: NOT FOUND (with where the words part from the source), DUPLICATE CONTENT, ALREADY REGISTERED. |
| Code sections | `qr_code_add`, `qr_code_list`, `qr_code_repath` | Register line ranges of a code file, each with a comment, and keep them while the file's hash holds. |
| Catalog and writers | `qr_var_set`, `qr_var_list`, `qr_coordinator_add`, `qr_coordinator_rm`, `qr_coordinator_list`, `qr_workhash_ensure` | Variables for extraction commands, the list of writer names, and a peer's persisted work-hash. |
| Safety net | `list_recent_trashbin_logs`, `restore_from_trashbin` | Every retired extraction is kept in a trashbin and can be brought back by `DOC~UUID`. |

Listings (`qr_extract_list`, `qr_code_list`, `qr_source_list`) come back as pages of 20 rows with a footer that names the next page and how to narrow the search, and a page never exceeds 8,000 characters.

## How a call is routed

```mermaid
flowchart LR
  A[agent] -->|tool call| M[MCP server]
  M -->|DOC~UUID| I[(global index<br/>systems.sqlite)]
  I -->|the one system that holds it| M
  M -->|QR_SYSTEM=folder, qr read ...| Q[qr script]
  Q --> S[(system folder<br/>refs.sqlite, reads.sqlite)]
  Q --> D[original document, in place]
  M --> R[(registry.sqlite<br/>folders, read log)]
```

- A `DOC~UUID` is resolved through `qr systems resolve-ref`: exactly one system or a refusal (not found, held by two systems). Other tools name the system with `system` (its 16-character id or its path).
- A write is recorded under a coordinator name: `QR_MCP_COORDINATOR` when set, otherwise the first name `qr coordinator list` prints. `qr` itself refuses a write by anyone who is not a coordinator.
- The calling session is read from the Claude Code process above the server (`<config dir>/sessions/<pid>.json`, at most six parents up). `QR_MCP_SESSION` overrides it.

## Install

Requirements: Node.js 20.19 or newer, Python 3 (for `qr`).

```bash
cd mcp
npm ci
npm run build          # tsc -> dist/
npm test               # unit tests plus an end-to-end run against the real qr script
```

Add it to your agent's configuration (the `qr` of this repository is found automatically; set `QR_SCRIPT` to use another):

```json
{
  "mcpServers": {
    "system-of-references": {
      "command": "node",
      "args": ["/absolute/path/to/system-of-references/mcp/dist/main.js"],
      "env": { "QR_MCP_HOME": "/absolute/path/to/a/folder/for/the/registry" }
    }
  }
}
```

## Settings

| Variable | Meaning |
|---|---|
| `QR_SCRIPT` | the `qr` script (default: `qr` of this repository, else the first `qr` on `PATH`) |
| `QR_MCP_HOME` | home folder of the registry and of `qr`'s own state (default `~/.config/system-of-references`) |
| `QR_SUBSCRIPTIONS` | folder of the global index (default `<home>/subscriptions`) |
| `QR_MCP_COORDINATOR` | the writer name used for every write (default: the first coordinator of the system) |
| `QR_MCP_READONLY=1` | refuse every write: the server then only reads |
| `QR_MCP_SESSION` | name the calling session by hand (tests, hosts that are not Claude Code) |

## Layout

| File | What |
|---|---|
| `src/main.ts` | stdio entry point |
| `src/tools.ts` | the registry tools, `read`, `verify`, `trace` |
| `src/qrcommands.ts` | one table row per `qr` command, paging, error wording, routing through the index |
| `src/registry.ts` | `registry.sqlite`: registered folders, the read log, a read-only view of the global index |
| `src/qr.ts` | running `qr` (never through a shell) and finding the calling session |
| `src/*.test.ts` | paging and error-wording tests, and `server.test.ts`, which drives the server with a real `qr` and a throwaway system |

## What is not in this edition

The server this was taken from also served a host product. Those parts need that product and are not here: copying pictures out of sources into an agent's folder, attaching extractions as Reading references of tasks, holding code citations for a human decision, co-editor invitations, listener scripts that run on events, comments stored beside extractions, and sources taken from session transcripts. The `qr` script of this repository has no commands for them either, so a tool for them would have nothing to call.
