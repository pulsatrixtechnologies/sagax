import { describe, expect, it } from "vitest";

import { looksLikeAbsoluteLocalPath, normalizeLocalPath } from "./local-path.ts";

describe("the one absolute local path rule (#5393)", () => {
  it("reads a home, a drive root and a UNC share as places", () => {
    expect(looksLikeAbsoluteLocalPath("~/Desktop/note.md")).toBe(true);
    expect(looksLikeAbsoluteLocalPath("/Users/me/reports/q3.md")).toBe(true);
    expect(looksLikeAbsoluteLocalPath(String.raw`C:\Users\me\report.md`)).toBe(true);
    expect(looksLikeAbsoluteLocalPath(String.raw`\\fileserver\team\plans`)).toBe(true);
    // A folder under a root is a place too; a bare root is not a file.
    expect(looksLikeAbsoluteLocalPath("~/Desktop/reports")).toBe(true);
    expect(looksLikeAbsoluteLocalPath("/Users")).toBe(false);
  });

  it("needs an extension for any other absolute path, so an API route stays prose", () => {
    expect(looksLikeAbsoluteLocalPath("/service/tickets/123")).toBe(false);
    expect(looksLikeAbsoluteLocalPath("/api/bots")).toBe(false);
    expect(looksLikeAbsoluteLocalPath("/tmp/report.pdf")).toBe(true);
    expect(looksLikeAbsoluteLocalPath("reports/q3.md")).toBe(false);
  });

  it("keeps spaces and rejects web links, wildcards and long text", () => {
    const spaced = "/Users/ada/Acme Corp inc/pages/AcmeCorp_Backups.drawio";
    expect(looksLikeAbsoluteLocalPath(spaced)).toBe(true);
    expect(looksLikeAbsoluteLocalPath("https://example.com/a.md")).toBe(false);
    expect(looksLikeAbsoluteLocalPath("/Users/me/a*.md")).toBe(false);
    expect(looksLikeAbsoluteLocalPath(`/Users/me/${"x".repeat(1100)}.md`)).toBe(false);
    expect(looksLikeAbsoluteLocalPath("")).toBe(false);
  });

  it("normalizes a file URL, backslashes and a leading ./", () => {
    expect(normalizeLocalPath("file:///Users/me/a%20b.md")).toBe("/Users/me/a b.md");
    expect(normalizeLocalPath(String.raw`C:\Users\me\report.md`)).toBe("C:/Users/me/report.md");
    expect(normalizeLocalPath("./notes.md")).toBe("notes.md");
  });
});
