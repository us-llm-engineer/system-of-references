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
| Documents | `doc add\|repath\|list`, `var set\|list` | writers; readers list |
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
python3 -m pytest -q tests
```

The tests run the real command line against throwaway system folders: exact-text and line-trace extraction, refusal of duplicate or overlapping passages, a changed document, coordinator rules, read-only database mode, the trashbin, citation checking, the allowlist, and the global index. No network is used.

## Limitations

- Linux and macOS style paths and `bash` are assumed; extraction commands run in a minimal environment (`SRC` plus declared variables).
- `notebooklm` sources need a separate command-line tool that is not part of this repository.
- Fetching a web page needs network access; pages that block simple fetches cannot be registered (a caller may hand in captured text through the `--from-stdin` fallback only when its own tooling sets `QR_MCP_HANDOFF=1`).
- The remote-agent mode (a thin client that forwards read commands to a local broker) expects the broker described in the `claude-in-gcp` repository.
- Sources derived from Claude Code session transcripts are not part of this edition.
