import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { CLAUDE_ARTIFACT_FORGET_MS, TrackedArtifactStore } from "./tracked.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) void removeTempDir(dir); });
function file(): string {
  const dir = mkdtempSync(join(tmpdir(), "claude-artifact-tracked-"));
  dirs.push(dir);
  return join(dir, "claude-artifacts.json");
}

const DAY = 24 * 60 * 60_000;
const START = Date.parse("2026-11-20T12:00:00.000Z");
const PERSON = "person@example.com";
const row = (n: number) => ({ principalId: PERSON, botId: "bot-1", url: `https://claude.ai/artifact/page${n}`, title: `Page ${n}` });

describe("TrackedArtifactStore 14-day rule [D-20261210-015]", () => {
  it("forgets a page published more than 14 days ago with no comment since, and keeps the others", () => {
    const clock = { now: START };
    const path = file();
    const store = new TrackedArtifactStore(path, () => new Date(clock.now));
    store.track(row(1));
    clock.now = START + 10 * DAY;
    store.track(row(2));
    clock.now = START + 14 * DAY;
    expect(store.watched(PERSON).map((item) => item.url)).toEqual([row(1).url, row(2).url]);
    clock.now = START + 14 * DAY + 60_000;
    expect(store.watched(PERSON).map((item) => item.url)).toEqual([row(2).url]);
    // forgotten for good: gone from the file too
    expect(readFileSync(path, "utf8")).not.toContain(row(1).url);
    expect(CLAUDE_ARTIFACT_FORGET_MS).toBe(14 * DAY);
  });

  it("a comment keeps a page watched for 14 days after it", () => {
    const clock = { now: START };
    const store = new TrackedArtifactStore(file(), () => new Date(clock.now));
    store.track(row(1));
    clock.now = START + 12 * DAY;
    store.noteCommented(PERSON, row(1).url, new Date(START + 12 * DAY).toISOString());
    clock.now = START + 20 * DAY;
    expect(store.watched(PERSON).map((item) => item.url)).toEqual([row(1).url]);
    // an older comment does not move it back
    store.noteCommented(PERSON, row(1).url, new Date(START + 2 * DAY).toISOString());
    clock.now = START + 26 * DAY + 60_000;
    expect(store.watched(PERSON)).toEqual([]);
  });

  it("a page published again is watched again", () => {
    const clock = { now: START };
    const store = new TrackedArtifactStore(file(), () => new Date(clock.now));
    store.track(row(1));
    clock.now = START + 15 * DAY;
    expect(store.watched(PERSON)).toEqual([]);
    store.track(row(1));
    expect(store.watched(PERSON).map((item) => item.url)).toEqual([row(1).url]);
  });
});
