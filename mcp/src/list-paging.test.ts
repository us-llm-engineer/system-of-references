import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LIST_DEFAULT, LIST_MAX_CHARS, pageOfLines } from "./qrcommands.js";

const rows = (n: number, width = 40): string => Array.from({ length: n }, (_, i) => `row-${String(i + 1).padStart(4, "0")}\t${"x".repeat(width)}`).join("\n");

describe("a listing is a small page, never the whole registry (a bare qr_code_list once returned 185 rows and 50,000 characters)", () => {
  it("a bare call returns the first 20 rows and a footer that names the next page and how to narrow", () => {
    const out = pageOfLines(rows(185), {});
    expect(out.split("\n").filter((l) => l.startsWith("row-"))).toHaveLength(LIST_DEFAULT);
    expect(out).toContain("# rows 1-20 of 185; page 1 of 10 (20 per page)");
    expect(out).toContain("page_num=2"); expect(out).toContain("search");
  });
  it("page_num works WITHOUT limit, and the last page is short", () => {
    const out = pageOfLines(rows(185), { page_num: 10 });
    expect(out.split("\n").filter((l) => l.startsWith("row-"))).toHaveLength(5);
    expect(out).toContain("# rows 181-185 of 185; page 10 of 10"); expect(out).not.toContain("Next:");
  });
  it("a page past the end is explained, not empty", () => {
    expect(pageOfLines(rows(30), { page_num: 3 })).toMatch(/page 3 does not exist: 30 rows, 2 pages of 20/);
    expect(pageOfLines(rows(30), { page_num: 0 })).toMatch(/page 0 does not exist/);
  });
  it("limit changes the page size (1 to 1000)", () => {
    expect(pageOfLines(rows(50), { limit: 5 }).split("\n").filter((l) => l.startsWith("row-"))).toHaveLength(5);
    expect(pageOfLines(rows(50), { limit: 5000 })).toContain("of 50; page 1 of 1 (1000 per page)");
  });
  it("a page never exceeds the character cap: long rows are cut off and the footer says so", () => {
    const out = pageOfLines(rows(20, 2000), {});
    expect(out.length).toBeLessThan(LIST_MAX_CHARS + 600);
    expect(out).toContain("the page was cut at 8000 characters, so lower limit");
    const one = pageOfLines("a\t" + "y".repeat(20000), {});
    expect(one.length).toBeLessThan(LIST_MAX_CHARS + 600); expect(one).toContain("…");
  });
  it("search filters the rows here only when qr cannot (filterHere); otherwise qr already did and nothing is dropped twice", () => {
    const text = "alpha one\nbeta two\nalpha three";
    expect(pageOfLines(text, { search: "ALPHA", filterHere: true })).toContain('# rows 1-2 of 2 matching "ALPHA"');
    expect(pageOfLines(text, { search: "alpha", filterHere: true }).split("\n")).not.toContain("beta two");
    expect(pageOfLines(text, { search: "alpha" })).toContain("beta two");
  });
  it("no rows is a plain line that names the search; header lines (#) stay at the top and are never paged", () => {
    expect(pageOfLines("", {})).toBe("# no rows");
    expect(pageOfLines("a\nb", { search: "zzz", filterHere: true })).toBe('# no rows match "zzz"');
    expect(pageOfLines("# audit: 3 documents\na\nb\nc", { limit: 2 }).split("\n")[0]).toBe("# audit: 3 documents");
  });
});

describe("the three listings are wired to it", () => {
  const c = readFileSync(new URL("./qrcommands.ts", import.meta.url), "utf8");
  it("qr_code_list, qr_source_list and qr_extract_list are marked as listings, qr no longer pages, and the dispatcher pages them", () => {
    for (const name of ["qr_code_list", "qr_source_list", "qr_extract_list"]) expect(c.split("\n").find((l) => l.includes(`name: "${name}"`))!).toMatch(/list: \{/);
    expect(c.split("\n").find((l) => l.includes('name: "qr_source_list"'))!).toMatch(/\.\.\.PAGE/);
    const pa = c.slice(c.indexOf("const pageArgs ="), c.indexOf("export const LIST_DEFAULT"));
    expect(pa.length).toBeGreaterThan(50); expect(pa).not.toMatch(/--limit|--page-num|needs limit/);   // only the filter goes to qr
    expect(c).not.toMatch(/page_num needs limit/);
    expect(c).toMatch(/if \(spec\.list\) return ok\(pageOfLines\(r\.out,/);
  });
});
