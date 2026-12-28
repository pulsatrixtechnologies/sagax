import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { citedPaths, citedPathWarnings, missingCitedPaths, type CitedPathsLook } from "./routine-cited-paths.ts";

describe("cited paths of a routine's instructions (#1996)", () => {
  it("finds absolute and home paths once each, with their line, never a URL or prose", () => {
    const text = [
      "Read /Users/osprey/reports/daily.md and `~/notes/wren.txt`.",
      "Open https://example.test/api/v1/items, then call /api and do it 24/7 and/or later.",
      "Again /Users/osprey/reports/daily.md, then write (/tmp/wren/out.json).",
    ].join("\n");
    expect(citedPaths(text)).toEqual([
      { path: "/Users/osprey/reports/daily.md", line: 1 },
      { path: "~/notes/wren.txt", line: 1 },
      { path: "/tmp/wren/out.json", line: 3 },
    ]);
  });

  it("reports only the missing ones, a ~/ path resolved under home, as warnings", () => {
    const present = new Set(["/Users/osprey/reports/daily.md", join("/home/wren", "notes", "wren.txt")]);
    const warnings = missingCitedPaths("See /Users/osprey/reports/daily.md\n~/notes/wren.txt and /srv/missing/file.csv", (p) => present.has(p), "/home/wren");
    expect(warnings).toEqual([{ code: "path_missing", path: "/srv/missing/file.csv", line: 2, message: expect.stringContaining("The run still starts") }]);
  });

  it("a failing exists check counts as missing, never throws", () => {
    expect(missingCitedPaths("/a/b", () => { throw new Error("denied"); })).toHaveLength(1);
  });
});

describe("cited paths are looked for where the routine will run (#7933)", () => {
  const text = "Run /workspace/scripts/report.sh\nthen read ~/notes/wren.txt";
  function remote(over: Partial<Extract<CitedPathsLook, { kind: "remote" }>> = {}) {
    const asked: string[][] = [];
    const look: CitedPathsLook = {
      kind: "remote", where: "in the place it runs", asleep: "the place is not running now", silent: "the place did not answer",
      awake: async () => true,
      exists: async (paths) => { asked.push([...paths]); return paths.map((path) => path.startsWith("/workspace/")); },
      ...over,
    };
    return { look, asked };
  }

  it("asks the place it runs in, and reports only what is missing there", async () => {
    const { look, asked } = remote();
    expect(await citedPathWarnings(text, look)).toEqual([
      { code: "path_missing", path: "~/notes/wren.txt", line: 2, message: "Line 2 cites ~/notes/wren.txt, which cannot be found in the place it runs. The run still starts." },
    ]);
    expect(asked).toEqual([["/workspace/scripts/report.sh", "~/notes/wren.txt"]]);
  });

  it("a place that is not up is not asked, and no path is called missing", async () => {
    const { look, asked } = remote({ awake: async () => false });
    const warnings = await citedPathWarnings(text, look);
    expect(warnings.map((warning) => warning.code)).toEqual(["path_unchecked", "path_unchecked"]);
    expect(warnings[0]?.message).toBe("Line 1 cites /workspace/scripts/report.sh. It was not checked: the place is not running now. The run still starts.");
    expect(asked).toEqual([]);
  });

  it("a place that fails or answers short is said as not checked", async () => {
    const broken = await citedPathWarnings(text, remote({ exists: async () => { throw new Error("gone"); } }).look);
    const short = await citedPathWarnings(text, remote({ exists: async () => [true] }).look);
    for (const warnings of [broken, short]) {
      expect(warnings.map((warning) => warning.code)).toEqual(["path_unchecked", "path_unchecked"]);
      expect(warnings[1]?.message).toContain("the place did not answer");
    }
  });

  it("a place the check does not read gives its reason; no cited path gives nothing", async () => {
    const look: CitedPathsLook = { kind: "unreachable", why: "it runs on a computer the check does not read" };
    expect(await citedPathWarnings("Run /workspace/scripts/report.sh", look)).toEqual([
      { code: "path_unchecked", path: "/workspace/scripts/report.sh", line: 1, message: "Line 1 cites /workspace/scripts/report.sh. It was not checked: it runs on a computer the check does not read. The run still starts." },
    ]);
    expect(await citedPathWarnings("Say hello.", look)).toEqual([]);
    expect(await citedPathWarnings("Say hello.", remote({ awake: async () => { throw new Error("never asked"); } }).look)).toEqual([]);
  });

  it("this machine keeps the disk check", async () => {
    expect(await citedPathWarnings("/no-such-folder-wren/in.csv", { kind: "here" })).toEqual([expect.objectContaining({ code: "path_missing", path: "/no-such-folder-wren/in.csv" })]);
  });
});
