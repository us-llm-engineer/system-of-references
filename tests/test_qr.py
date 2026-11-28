"""End-to-end tests of the qr script: every test runs the real command line against a throwaway system folder."""
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

QR = Path(__file__).resolve().parent.parent / "qr"
TEXT = (
    "The quick brown fox jumps over the lazy dog. A second sentence stands alone here.\n"
    "line two of the file\n"
    "line three of the file\n"
    "line four of the file\n"
)


@pytest.fixture()
def env(tmp_path):
    home = tmp_path / "home"; home.mkdir()
    system = tmp_path / "system"
    doc = tmp_path / "doc.txt"; doc.write_text(TEXT)
    e = {**os.environ, "HOME": str(home), "QR_SUBSCRIPTIONS": str(tmp_path / "subs"), "QR_MCP_HOME": str(home / "cfg")}
    e.pop("QR_SYSTEM", None)
    return {"env": e, "system": system, "doc": doc, "tmp": tmp_path}


def qr(ctx, *args, check=True):
    r = subprocess.run([sys.executable, "-I", str(QR), "--system", str(ctx["system"]), *args], env=ctx["env"], capture_output=True, text=True, timeout=60)
    if check and r.returncode != 0:
        raise AssertionError(f"qr {' '.join(args)} exited {r.returncode}\n{r.stdout}\n{r.stderr}")
    return r


def ready(ctx):
    qr(ctx, "init", "--coordinators", "boss")
    qr(ctx, "doc", "add", "d1", str(ctx["doc"]), "--as", "boss")


def add_text(ctx, words, **kw):
    out = qr(ctx, "extract", "add", "d1", "--text", words, "--note", "n", "--as", "boss", **kw)
    return out


def ref_of(ctx):
    line = qr(ctx, "extract", "list", "d1").stdout.splitlines()[-1]
    return line.split("\t")[0]


def test_exact_text_extraction_reads_back_verifies_and_audits(env):
    ready(env)
    add_text(env, "A second sentence stands alone here.")
    ref = ref_of(env)
    assert "A second sentence stands alone here." in qr(env, "read", ref).stdout
    assert qr(env, "verify", ref, "second sentence").stdout.startswith("ok ")
    assert qr(env, "verify", ref, "not in it", check=False).returncode == 1
    assert "0 problems" in qr(env, "audit").stdout


def test_words_that_occur_twice_or_not_at_all_are_refused(env):
    ready(env)
    env["doc"].write_text("twin words here and twin words here again\n")
    qr(env, "doc", "repath", "d1", str(env["doc"]), "--as", "boss", check=False)   # the hash changed: repath is refused
    # a new document with the repeated phrase
    d2 = env["tmp"] / "d2.txt"; d2.write_text("twin words here and twin words here again\n")
    qr(env, "doc", "add", "d2", str(d2), "--as", "boss")
    r = qr(env, "extract", "add", "d2", "--text", "twin words here", "--note", "n", "--as", "boss", check=False)
    assert r.returncode != 0 and "2 time" in r.stderr
    r = qr(env, "extract", "add", "d2", "--text", "words that are absent", "--note", "n", "--as", "boss", check=False)
    assert r.returncode != 0 and "0 time" in r.stderr


def test_line_trace_keeps_ranges_comments_and_refuses_overlap(env):
    ready(env)
    out = qr(env, "extract", "add", "d1", "--lines", "2-3=two lines", "--note", "n", "--as", "boss").stdout
    assert "@@ lines 2-3 @@" in out and "line two of the file" in out
    ref = ref_of(env)
    traces = json.loads(qr(env, "traces", ref).stdout)
    assert traces == [{"start": 2, "end": 3, "comment": "two lines"}]
    r = qr(env, "extract", "add", "d1", "--lines", "3-4=overlaps", "--note", "n", "--as", "boss", check=False)
    assert r.returncode != 0 and "share lines" in r.stderr
    r = qr(env, "extract", "add", "d1", "--lines", "4-4", "--note", "n", "--as", "boss", check=False)
    assert r.returncode != 0 and "comment" in r.stderr


def test_a_changed_document_fails_loudly(env):
    ready(env)
    add_text(env, "A second sentence stands alone here.")
    ref = ref_of(env)
    env["doc"].write_text(TEXT + "one more line\n")
    r = qr(env, "read", ref, check=False)
    assert r.returncode != 0 and "CORRUPTED" in r.stderr
    assert qr(env, "audit", check=False).returncode == 1


def test_only_coordinators_write_and_the_last_one_cannot_retire(env):
    ready(env)
    r = qr(env, "doc", "add", "d9", str(env["doc"]), "--as", "stranger", check=False)
    assert r.returncode != 0 and "not a coordinator" in r.stderr
    r = qr(env, "coordinator", "rm", "boss", "--as", "boss", check=False)
    assert r.returncode != 0 and "last coordinator" in r.stderr
    qr(env, "coordinator", "add", "second", "--as", "boss")
    qr(env, "coordinator", "rm", "boss", "--as", "second")
    assert qr(env, "coordinator", "list").stdout.split()[0] == "second"


def test_refs_database_is_read_only_between_writes(env):
    ready(env)
    assert oct((env["system"] / "refs.sqlite").stat().st_mode & 0o777) == "0o444"


def test_removed_extraction_goes_to_the_trashbin_and_comes_back(env):
    ready(env)
    add_text(env, "A second sentence stands alone here.")
    ref = ref_of(env); doc, uuid = ref.split("~")
    qr(env, "extract", "rm", "d1", "--uuid", uuid, "--as", "boss")
    assert qr(env, "extract", "list", "d1").stdout.strip() == ""
    assert ref in qr(env, "trash", "list").stdout
    qr(env, "trash", "restore", ref, "--as", "boss")
    assert "A second sentence stands alone here." in qr(env, "read", ref).stdout


def test_check_verifies_citations_and_names_the_failures(env):
    ready(env)
    add_text(env, "A second sentence stands alone here.")
    ref = ref_of(env)
    good = env["tmp"] / "good.md"; good.write_text(f'A claim: `{ref}` "second sentence"\n')
    assert "1 citations verified, 0 failed" in qr(env, "check", str(good)).stdout
    bad = env["tmp"] / "bad.md"; bad.write_text(f'A claim: `{ref}` "words the passage never said"\n')
    r = qr(env, "check", str(bad), check=False)
    assert r.returncode == 1 and "not in" in r.stdout


def test_web_sources_only_from_the_allowlist_over_https(env):
    ready(env)
    r = qr(env, "source", "add", "web", "http://en.wikipedia.org/wiki/Fox", "--as", "boss", check=False)
    assert r.returncode != 0 and "allowlist" in r.stderr
    r = qr(env, "source", "add", "web", "https://example.invalid/page", "--as", "boss", check=False)
    assert r.returncode != 0 and "allowlist" in r.stderr
    r = qr(env, "source", "add", "web", "https://127.0.0.1/", "--as", "boss", check=False)
    assert r.returncode != 0


def test_global_index_names_the_system_that_holds_a_reference(env):
    ready(env)
    add_text(env, "A second sentence stands alone here.")
    ref = ref_of(env)
    r = subprocess.run([sys.executable, "-I", str(QR), "systems", "resolve-ref", ref], env=env["env"], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0 and r.stdout.strip() == str(env["system"].resolve())
    unknown = subprocess.run([sys.executable, "-I", str(QR), "systems", "resolve-ref", "nope~00000000-0000-0000-0000-000000000000"], env=env["env"], capture_output=True, text=True, timeout=60)
    assert unknown.returncode == 3
