// #5949: an id read back from a file the server acts on by itself names
// folders that are then removed whole; no id may name a parent folder.
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { idPathInside, isCanonicalStoreId, isOneSegment, isStoreId, storeIdKey, UnsafeIdPathError } from "./store-id.ts";

const ROOT = join("/", "data", "workspaces");

describe("store ids and the paths named after them (#5949)", () => {
  it("takes the store's own ids and nothing else", () => {
    for (const id of [crypto.randomUUID(), "h-0", "bot_1", "A".repeat(128)]) expect(isStoreId(id)).toBe(true);
    for (const id of ["", ".", "..", "a/b", "/abs", "a\\b", "a.b", "a b", "a\0b", "A".repeat(129), 7, null, undefined, ["a"], { id: "a" }]) {
      expect(isStoreId(id)).toBe(false);
    }
  });

  it("holds an id read back to the form the store makes, and compares ids as a file system that ignores case does", () => {
    for (const id of [crypto.randomUUID(), "h-0", "bot_1", "a".repeat(128)]) expect(isCanonicalStoreId(id)).toBe(true);
    for (const id of [crypto.randomUUID().toUpperCase(), "Bot-1", "A", "", "..", "a/b", 7, null]) expect(isCanonicalStoreId(id)).toBe(false);
    expect(storeIdKey("ABC-def")).toBe(storeIdKey("abc-DEF"));
  });

  it("refuses an id that could name its folder or anything above it", () => {
    for (const id of ["", ".", "..", "a/b", "../x", "/abs", "a\\b", "a\0b", 7, null]) {
      expect(isOneSegment(id)).toBe(false);
      expect(() => idPathInside(ROOT, id, join(ROOT, String(id)))).toThrow(UnsafeIdPathError);
    }
    // a path built from a fine id that still leaves its folder
    expect(() => idPathInside(ROOT, "bot", join(ROOT, "..", "bot"))).toThrow(UnsafeIdPathError);
    expect(() => idPathInside(ROOT, "bot", ROOT)).toThrow(UnsafeIdPathError);
    expect(() => idPathInside(ROOT, "bot", join(ROOT, "bot", "deeper"))).toThrow(UnsafeIdPathError);
    expect(() => idPathInside(ROOT, "bot", join("/", "elsewhere", "bot"))).toThrow(UnsafeIdPathError);
  });

  it("gives back the path of one entry inside its folder, as given", () => {
    expect(idPathInside(ROOT, "bot-1", join(ROOT, "bot-1"))).toBe(join(ROOT, "bot-1"));
    expect(idPathInside(ROOT, "t-1", join(ROOT, "t-1.ndjson"))).toBe(join(ROOT, "t-1.ndjson"));
    expect(idPathInside(ROOT, "t-1", join(ROOT, "messages-t-1.json.imported"))).toBe(join(ROOT, "messages-t-1.json.imported"));
  });
});
