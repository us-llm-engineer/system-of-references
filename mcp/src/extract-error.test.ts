// What an agent reads when qr_extract_add is refused: NOT FOUND says what matching ignores and passes on where the words part
// from the source; a duplicate and an existing passage keep their messages; a failure is never shown with an empty reason.
import { describe, expect, it } from "vitest";
import { extractAddError } from "./qrcommands.js";

describe("extractAddError", () => {
  it("NOT FOUND passes on where the words part from the source, and says what matching ignores", () => {
    const m = extractAddError("qr: refused: those words occur 0 time(s) in wiki-jwt; an extraction must occur exactly once (give the exact words as the source has them). Where they part: the first 12 of 236 words match (...may contain session state); then you wrote 'alg' where the source has 'algorithm none'");
    expect(m).toMatch(/^rejected: NOT FOUND\./);
    expect(m).toContain("Where they part: the first 12 of 236 words match");
    expect(m).toContain("[math]");
  });
  it("NOT FOUND from an older qr (no detail) still reads cleanly", () => {
    expect(extractAddError("qr: refused: those words occur 0 time(s) in d; an extraction must occur exactly once")).not.toContain("Where they part");
  });
  it("duplicates and existing passages keep their messages", () => {
    expect(extractAddError("qr: refused: those words occur 3 time(s) in d; x")).toContain("match 3 places");
    expect(extractAddError("qr: refused: this passage is already d~abc; each extraction is unique")).toBe("rejected: ALREADY REGISTERED as d~abc.");
  });
  it("a command failure with nothing after the colon never stays an empty reason", () => {
    const m = extractAddError("qr: the extraction command for wiki-jwt failed (exit 1):");
    expect(m).toContain("printed nothing and gave no error text");
    expect(extractAddError("qr: the extraction command for d failed (exit 2): grep: bad")).toBe("qr: the extraction command for d failed (exit 2): grep: bad");
  });
});
