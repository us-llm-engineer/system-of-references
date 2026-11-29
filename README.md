# system-of-references

**A strict system of references over original documents.** Work that rests on a source drifts when each reader picks their own slice of it: one grep here, a `head` there. Two readers then quote different sentences, and a sentence the source never said gets written down with confidence. This tool makes every reference an exact, re-checkable passage of an original document, and nothing else.

`qr` is one Python file (standard library only, plus `bash` and `openssl` for signed settings). It is the reference engine used by the sibling repository `claude-workflow`, where a task is ticked only after its Reading references were read through it.

## The idea

- **The documents are never owned.** They stay where their owner keeps them. The system records each document's path and SHA-256, and fails loudly when it is moved or corrupted.
- **The system owns only the traces.** A trace is an *extraction*: a shell command that prints exactly the passage being referenced, with a UUID unique within its document. You never write the command; `qr` finds the passage from your exact words.
- **Every read re-runs the extraction** and checks the output's fingerprint. Nothing extracted is stored, so nothing copies the source.
- **Interpretation is free, provenance is mechanical.** Summaries and briefs may rule as they like, but every claim cites `` `DOC~UUID` "exact words" ``, and `qr check` verifies each citation against the source.

## Install and run

Requirements: Python 3 and `bash`. Nothing to install: copy `qr` anywhere on your `PATH`.

```bash
mkdir -p $HOME/refs
export QR_SYSTEM=$HOME/refs/my-system        # the data folder of one system (it never holds a copy of qr)
qr init --coordinators me                    # create refs.sqlite and reads.sqlite
qr doc add paper ~/papers/paper.txt --as me  # register an original in place
qr extract add paper --text "the exact words of the passage" --note "why" --as me
qr extract list paper                        # DOC~UUID  chars  note  [author]  command
qr read paper~<uuid>                         # re-run, check, print
qr verify paper~<uuid> "exact words"         # exit 0 only if the passage still contains them
qr check brief.md --strict                   # every `DOC~UUID` "quote" citation in a derived document
qr audit                                     # every document hash and every extraction re-run
```

Name the system with `--system DIR` or `QR_SYSTEM`. `qr -h` lists every command.

## Commands

| Group | Commands | Who |
|---|---|---|
| Create | `init`, `coordinator add\|rm\|list` | coordinators write; anyone lists |
| Documents | `doc add\|repath\|rename\|list`, `var set\|list` | writers; readers list |
| Sources | `source add <web\|arxiv\|notebooklm> ADDRESS`, `source list` | writers |
| Extractions | `extract add --text ...`, `extract add --lines S-E=comment`, `extract list\|rm\|status`, `traces` | writers add and remove; anyone lists and reads |
| Code sections | `code add --file F --lines S-E=what it does` | writers |
| Reading | `read`, `verify`, `check`, `audit`, `whoami` | everyone |
| Safety net | `trash list\|restore\|import`, `strict on\|off\|status` | writers |
| Many systems | `systems sync\|discover\|list\|resolve-ref\|resolve-hash\|check\|prune\|forget` | everyone |

How a passage is registered:

1. **Exact text.** `qr extract add DOC --text "words"`: the words (whitespace, dash and quote variants, zero-width characters, wiki markers and TeX normalised on both sides) must occur **exactly once** in the source and must not be registered already. `qr` writes the command, runs it, and checks it prints exactly the passage. A web or arXiv passage may be given as `first words [...] last words`; it is widened to whole sentences and refused if it runs into page navigation. An extraction is at most 400 words (at least 100 for a web or arXiv page, 30 for a notebook answer, unless the page is shorter).
2. **Line trace.** `--lines S-E=comment`, repeatable: one extraction with several ranges, each with its own comment. Ranges of one document never overlap.
3. **Sources fetched by `qr` itself.** A web source must be an `https` address on the allowlist, must not resolve to a private address, and redirects are re-checked. No caller-supplied file is accepted as a source. The text is kept as a hashed snapshot and is read-only.

Two rules about sources and names:

- **A document name never holds whitespace.** Every run of spaces, tabs and newlines in a name (`source add --name`, `doc rename NEW`) becomes one `-`, and `qr` says so when it converted the name (`Image Matching  Across` is stored as `Image-Matching-Across`). A `DOC~UUID` is read as one word by the tools, so a space would lose the reference. `doc rename OLD NEW` renames a document: its extractions keep their UUIDs and their references follow the new name.
- **An arXiv page that is an empty shell is read from its PDF.** Some papers are typeset by including their own PDF pages, and their HTML page renders as "Untitled Document" with no section and no reference. Register the same `https://arxiv.org/html/<id>` address: `qr` checks the page (a title, sections, references and enough text mean it is a paper), and only a suspect page makes it fetch `https://arxiv.org/pdf/<id>` from arxiv.org, convert the PDF to text, and keep that text as the snapshot, with a first line that says so. The PDF is used only when it holds far more text than the page. The conversion needs PyMuPDF or pypdf for the Python that runs `qr`; it runs in one fixed helper process (the script itself runs isolated, without user site packages). `/pdf/` and `/abs/` addresses stay refused.

## A worked example

One system, one document, one extraction, one read, one citation check and one corrupted document (real output; the UUID is shortened):

```console
$ qr init --coordinators me
# initialised refs.sqlite (coordinators: me) and reads.sqlite
$ qr doc add paper ~/papers/paper.txt --as me
# document paper -> /home/me/papers/paper.txt
$ qr extract add paper --text "A damping factor of 0.85 is the usual choice." --note "the usual damping factor" --as me
paper~196d4b00-...	46 chars
A damping factor of 0.85 is the usual choice.
$ qr read paper~196d4b00-...
# paper~196d4b00-... (46 chars)  the usual damping factor
A damping factor of 0.85 is the usual choice.
$ qr verify paper~196d4b00-... "0.85"
ok paper~196d4b00-...
$ qr check brief.md --strict          # brief.md: The usual damping factor is 0.85. `paper~196d4b00-...` "0.85"
# 1 citations verified, 0 failed, 0 claim lines cite nothing
$ qr audit
# audit: 1 documents, 1 extractions, 0 problems
$ echo "one more line" >> ~/papers/paper.txt
$ qr read paper~196d4b00-...
qr: DOCUMENT CORRUPTED: paper at /home/me/papers/paper.txt has sha256 2bf8835411da, registered b405548f278d; no extraction of it can be trusted
```

## How a read works

```mermaid
flowchart LR
  R[reader] -->|qr read DOC~UUID| Q[qr]
  Q -->|1. path and sha256| DB[(refs.sqlite)]
  Q -->|2. hash the document| D[original document, in place]
  Q -->|3. run the extraction command| D
  Q -->|4. fingerprint of the output| DB
  Q -->|5. log the read| RD[(reads.sqlite)]
  Q -->|the passage| R
```

A read fails loudly at step 2 (the document moved or changed) or step 4 (the passage no longer prints the same words). Nothing extracted is ever stored, so there is no second copy to drift.

## The MCP server

[`mcp/`](mcp/) is an MCP server over stdio in front of `qr`: one tool per command (29 in all), a registry of the systems an agent works with, `DOC~UUID` routing through the global index, and a log of who read what. Its README has the tool table, the settings and the configuration to paste.

```bash
cd mcp && npm ci && npm run build && npm test
```

## Layout

| Path | What |
|---|---|
| `qr` | the whole engine: one Python file |
| `tests/test_qr.py` | the command-line tests (pytest) |
| `mcp/` | the MCP server (TypeScript): `src/`, its tests, its README |
| `LICENSE` | MIT |

## Files of a system

| File | What |
|---|---|
| `refs.sqlite` | documents, variables, extractions, line traces, coordinators, trashbin. Written only by coordinators; mode 444 between writes. |
| `reads.sqlite` | the read log and work-hashes. Read commands write here. |
| `sources/` | hashed snapshots of web, arXiv and notebook sources (or one shared `original-sources/` folder under `~/.config/system-of-references`). |

A global index (`~/.config/system-of-references/subscriptions/systems.sqlite`) lets a `DOC~UUID` and a work-hash name exactly one system wherever it lives. `extract add` refuses a `DOC~UUID` that another system already holds.

## Settings

| Variable | Meaning |
|---|---|
| `QR_SYSTEM` | the system folder (same as `--system`) |
| `QR_MCP_HOME` | home folder for the allowlist, the signed state and the shared sources (default `~/.config/system-of-references`) |
| `QR_ALLOWLIST` | JSON file listing allowed hosts (default: `en.wikipedia.org` and `arxiv.org/html`); patterns are `host`, `host/prefix`, `*.host` |
| `QR_NLM` | notebook command-line tool for `notebooklm` sources |
| `QR_SUBSCRIPTIONS` | folder of the global index and subscriptions |

If `human.pub` and a signed `human-state.json` exist in the home folder, the allowlist and the allowed source kinds come from that signed record (checked with `openssl`); a missing or forged record falls back to the closed defaults.

## Tests

```bash
python3 -m pytest -q tests          # the qr script
cd mcp && npm ci && npm test        # the MCP server, against the real qr script
```

The tests of `qr` run the real command line against throwaway system folders: exact-text and line-trace extraction, refusal of duplicate or overlapping passages, a changed document, coordinator rules, read-only database mode, the trashbin, citation checking, the allowlist, the global index, document names and renaming, and the arXiv shell fallback (with the network stubbed and a PDF made in the test). No network is used.

## Limitations

- Linux and macOS style paths and `bash` are assumed; extraction commands run in a minimal environment (`SRC` plus declared variables).
- `notebooklm` sources need a separate command-line tool that is not part of this repository.
- Fetching a web page needs network access; pages that block simple fetches cannot be registered (a caller may hand in captured text through the `--from-stdin` fallback only when its own tooling sets `QR_MCP_HANDOFF=1`).
- The remote-agent mode (a thin client that forwards read commands to a local broker) expects the broker described in the `claude-in-gcp` repository.
- Sources derived from Claude Code session transcripts are not part of this edition.
- `qr init` needs the parent of the system folder to exist; it names the folder when it does not.
- The MCP server runs `qr` as a child process and trusts the session file of the Claude Code process above it for attribution. That is attribution against mistakes, not authentication: a process of the same user can name any session.
