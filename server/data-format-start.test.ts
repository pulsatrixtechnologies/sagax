// The data folder's mark at the server's start (#5898, upstream #5172):
// ensureDirs reads it before it creates, repairs or migrates anything, and
// writes it atomically, never through a symlink, never stopping the start on
// a write failure. The mark module itself is electron/data-format.mjs.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DATA_FORMAT, DATA_FORMAT_FILE } from "../electron/data-format.mjs";
import { DATA_DIR, EVENTS_DIR, NATIVE_DIR, ensureDirs } from "./config.ts";

const mark = join(DATA_DIR, DATA_FORMAT_FILE);

describe("the data folder's mark at the server's start", () => {
  beforeEach(() => {
    // The suite's own throwaway home (server/testing/setup.ts), never a real data folder.
    expect(DATA_DIR.startsWith(process.env.HOME ?? "\0")).toBe(true);
    expect(DATA_DIR.startsWith(tmpdir()) || DATA_DIR.startsWith("/private" + tmpdir())).toBe(true);
    rmSync(DATA_DIR, { recursive: true, force: true });
    mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(DATA_DIR, { recursive: true, force: true });
  });

  it("refuses a folder a newer release marked before it creates, repairs or migrates anything", () => {
    const text = `${JSON.stringify({ format: DATA_FORMAT + 1 })}\n`;
    writeFileSync(mark, text, { mode: 0o600 });
    expect(() => ensureDirs()).toThrow(new RegExp(`newer release \\(data format ${DATA_FORMAT + 1}\\)`));
    expect(existsSync(EVENTS_DIR)).toBe(false);
    expect(existsSync(NATIVE_DIR)).toBe(false);
    expect(readFileSync(mark, "utf8")).toBe(text);
  });

  it.skipIf(process.platform === "win32")("marks the folder with a real file, atomically, and never through a symlink", () => {
    const outside = join(DATA_DIR, "..", "elsewhere.json");
    const text = `${JSON.stringify({ format: DATA_FORMAT })}\n`;
    writeFileSync(outside, text);
    symlinkSync(outside, mark);
    try {
      ensureDirs();
      expect(lstatSync(mark).isFile()).toBe(true);
      expect(JSON.parse(readFileSync(mark, "utf8")).format).toBe(DATA_FORMAT);
      expect(readFileSync(outside, "utf8")).toBe(text);
      expect(readdirSync(DATA_DIR).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    } finally {
      rmSync(outside, { force: true });
    }
  });

  it("logs a mark it cannot write, and the start goes on with the folder unmarked", () => {
    mkdirSync(mark);
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => { errors.push(args.map(String).join(" ")); });
    expect(() => ensureDirs()).not.toThrow();
    expect(errors.join("\n")).toContain("could not write the data folder's mark");
    expect(lstatSync(mark).isDirectory()).toBe(true);
    expect(existsSync(EVENTS_DIR)).toBe(true);
  });
});

it("docs/self-hosting.md says what each number fences, and that a newer bot-registry.db reads as unreadable", () => {
  const docs = readFileSync(join(import.meta.dirname, "..", "docs", "self-hosting.md"), "utf8");
  const start = docs.indexOf("Going back to an older release");
  expect(start).toBeGreaterThan(-1);
  const section = docs.slice(start, docs.indexOf("Stop the server before a filesystem backup", start));
  expect(section).not.toMatch(/\(or a database\)/);
  for (const name of ["data-format.json", "runtime.db", "bot-registry.db"]) expect(section).toContain(name);
  expect(section).toMatch(/newer `?bot-registry\.db`?[\s\S]{0,80}reads as unreadable/);
});
