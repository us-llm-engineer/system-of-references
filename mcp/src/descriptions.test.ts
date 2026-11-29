// The tool descriptions state the rules qr applies, so an agent reads them before it calls: names never hold whitespace, and an arXiv paper whose HTML page is an empty shell is read from its PDF.
import { describe, expect, it } from "vitest";
import { SPECS } from "./qrcommands.js";

const spec = (name: string) => SPECS.find((s) => s.name === name)!;

describe("tool descriptions", () => {
  it("qr_source_add says that whitespace in a name becomes one dash and that an empty arXiv page is read from its PDF", () => {
    const d = spec("qr_source_add").description;
    expect(d).toContain("NAME RULE");
    expect(d).toContain("'Image-Matching-Across'");
    expect(d).toContain("ARXIV RULE");
    expect(d).toContain("converted to plain text");
  });
  it("qr_extract_add carries the arXiv rule too, since the extraction is made from the converted text", () => {
    expect(spec("qr_extract_add").description).toContain("ARXIV RULE");
  });
  it("qr_doc_rename exists, is a write, and maps to `qr doc rename OLD NEW`", () => {
    const s = spec("qr_doc_rename");
    expect(s).toBeDefined();
    expect(s.write).toBe(true);
    expect(s.args({ old: "Old Name", new_name: "New  Name" })).toEqual(["doc", "rename", "Old Name", "New  Name"]);   // the script does the conversion: the tool passes the words as given
    expect(s.description).toContain("every run of whitespace");
  });
});
