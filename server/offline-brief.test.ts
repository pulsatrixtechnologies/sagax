// The computer's half of the offline brief (#8606, #6579): one bot's brief
// stored and read back, nothing readable from another bot's file, a name
// that cannot escape the folder, and a conversation marked as answered from
// a brief while the organization server is down.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { isOwnerOnlyProtected } from "./owner-only-acl.ts";
import {
  listOfflineBriefs, markOfflineConversation, offlineBriefFingerprint, readOfflineBrief,
  readOfflineConversation, saveOfflineBrief, type OfflineBrief,
} from "./offline-brief.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function root(): string {
  const dir = mkdtempSync(join(tmpdir(), "offline-brief-"));
  roots.push(dir);
  return dir;
}

function brief(over: Partial<OfflineBrief> = {}): OfflineBrief {
  return {
    botId: "bot-1", name: "Ada", model: "nimbus-mini",
    soul: "A chief of staff. Warm, brief.", rules: "Never invent a result.",
    memoryLines: ["2026-12-18 the week review moved"], skillNames: ["calendar"],
    updatedAt: 1_700_000_000_000, ...over,
  };
}

describe("offline brief store", () => {
  it("stores a brief and reads it back, unreadable as only the person reads it", () => {
    const dir = root();
    saveOfflineBrief(dir, brief());
    expect(readOfflineBrief(dir, "bot-1")).toMatchObject({ botId: "bot-1", soul: "A chief of staff. Warm, brief.", rules: "Never invent a result." });
    expect(isOwnerOnlyProtected(join(dir, "offline-briefs", "bot-1.json"))).toBe(true);
  });

  it("reads nothing from another bot's file, and nothing from a name that escapes the folder", () => {
    const dir = root();
    saveOfflineBrief(dir, brief());
    expect(readOfflineBrief(dir, "bot-2")).toBeNull();
    expect(readOfflineBrief(dir, "../escape")).toBeNull();
    expect(readOfflineBrief(dir, "a/b")).toBeNull();
  });

  it("lists the stored briefs, newest first, and fingerprints what they carry", () => {
    const dir = root();
    saveOfflineBrief(dir, brief({ botId: "bot-1", updatedAt: 1 }));
    saveOfflineBrief(dir, brief({ botId: "bot-2", updatedAt: 2 }));
    expect(listOfflineBriefs(dir).map((row) => row.botId)).toEqual(["bot-2", "bot-1"]);
    const again = readOfflineBrief(dir, "bot-1")!;
    expect(offlineBriefFingerprint(again)).toBe(offlineBriefFingerprint(readOfflineBrief(dir, "bot-1")!));
    expect(offlineBriefFingerprint({ ...again, rules: "Different." })).not.toBe(offlineBriefFingerprint(again));
  });

  it("marks a conversation as answered from a brief, per conversation", () => {
    const dir = root();
    expect(readOfflineConversation(dir, "t-1")).toBeNull();
    markOfflineConversation(dir, "t-1", "bot-1");
    expect(readOfflineConversation(dir, "t-1")).toMatchObject({ botId: "bot-1" });
    expect(readOfflineConversation(dir, "t-2")).toBeNull();
    // the mark is a file of its own, not mixed into a brief
    expect(JSON.parse(readFileSync(join(dir, "offline-briefs", "conversations.json"), "utf8"))["t-1"]).toMatchObject({ botId: "bot-1" });
  });
});