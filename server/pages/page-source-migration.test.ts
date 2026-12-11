// The stored artifacts move into the page registry once (M-20261210-003):
// a copy of a real-shaped artifacts.json (version 1, artifacts and their
// kept documents), every field kept, idempotent, and resumable after an
// interruption.
import { existsSync, mkdtempSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createArtifactStore } from "../artifacts/artifacts.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { migrateStoredArtifacts } from "./page-source-migration.ts";
import { createPageSourceStore, joinArtifactStores } from "./page-source-store.ts";
import { PublishedPages } from "./published-pages.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) removeTempDir(dir); });

const T = 1_765_000_000_000;
const command = { kind: "command", command: "cat stats.json" };
const tool = { kind: "tool", tool: "mcp__agents__workspace_read", args: { path: "tickets.json" } };

/** The shape artifacts.json has on a server: invented names and values. */
const REAL_SHAPED = {
  version: 1,
  artifacts: [
    {
      id: "art_Qm9hcmQxMjM0", botId: "bot_sample_a", threadId: "thr_sample_1", ownerPrincipalId: "ana@example.test",
      title: "Open tickets", html: "<div id=n></div><script>sagax.onData(function(d){n.textContent=d.open})</script>",
      source: tool, intervalSeconds: 300, favorite: true, popped: true, bounds: { x: 40, y: 60, width: 420, height: 320 },
      createdAt: T, updatedAt: T + 9_000, rev: 9,
      refresh: { state: "ok", failures: 0, lastRunAt: T + 9_000, lastOkAt: T + 9_000 },
      data: { at: T + 9_000, value: { open: 12 } },
    },
    {
      id: "art_Q3B1MTIzNDU2", botId: "bot_sample_a", ownerPrincipalId: "ben@example.test",
      title: "CPU", html: "<p id=v></p>", source: command, intervalSeconds: 60, favorite: false, popped: false,
      createdAt: T + 1_000, updatedAt: T + 4_000, rev: 7,
      refresh: { state: "paused", failures: 3, lastRunAt: T + 4_000, lastOkAt: T + 2_000, error: "The command exited with 1." },
    },
    {
      id: "art_UGxhaW4xMjM0", botId: "bot_sample_b", threadId: "thr_sample_2",
      title: "Notes", html: "<h1>Notes</h1>", favorite: false, popped: false,
      createdAt: T + 2_000, updatedAt: T + 2_000, rev: 1, refresh: { state: "idle", failures: 0 },
    },
  ],
  history: {
    art_Qm9hcmQxMjM0: [
      { rev: 2, at: T + 1_000, title: "Tickets", html: "<p>v1</p>", source: tool, intervalSeconds: 600, data: { at: T + 900, value: { open: 3 } } },
      { rev: 5, at: T + 5_000, title: "Open tickets", html: "<p>v2</p>", source: tool, intervalSeconds: 300, data: { at: T + 4_900, value: { open: 8 } } },
    ],
  },
};

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "sagax-page-migration-"));
  dirs.push(dir);
  const file = join(dir, "artifacts.json");
  const sources = join(dir, "page-sources.json");
  writeFileSync(file, JSON.stringify(REAL_SHAPED), { mode: 0o600 });
  // what the server read before the move, through its own store
  const before = createArtifactStore({ file });
  const expected = before.all().map((artifact) => ({ artifact: { ...artifact }, versions: before.versions(artifact.id) }));
  const pages = new PublishedPages(join(dir, "pages"), () => T + 100_000);
  const open = () => createPageSourceStore({ pages, file: sources });
  return { dir, file, sources, pages, expected, open };
}

describe("moving the stored artifacts into the page registry", () => {
  it("keeps every artifact under its id with its owner, versions, data, refresh state, pin and window, as a private page", () => {
    const { file, sources, pages, expected, open } = setup();
    const report = migrateStoredArtifacts({ file, sources, pages });
    expect(report.moved.sort()).toEqual(expected.map((entry) => entry.artifact.id).sort());
    expect(report.left).toEqual([]);
    // artifacts.json is out of every read, kept aside whole
    expect(existsSync(file)).toBe(false);
    expect(JSON.parse(readFileSync(`${file}.moved`, "utf8"))).toEqual(REAL_SHAPED);
    const store = open();
    for (const { artifact, versions } of expected) {
      // the artifact every older reader asks for reads exactly the same
      expect({ ...store.get(artifact.id)! }).toEqual(artifact);
      expect(store.versions(artifact.id)).toEqual(versions);
      const page = pages.get(artifact.id)!;
      expect(page).toMatchObject({ status: "draft", access: "private", currentVersion: null, audience: { kind: "person" }, botId: artifact.botId, threadId: artifact.threadId ?? "", pinned: artifact.favorite });
      expect(page.ownerId).toBe(artifact.ownerPrincipalId);
      expect(page.linkId).toBeUndefined();
    }
    // every earlier document kept, numbered by its rev, past nothing
    expect(pages.get("art_Qm9hcmQxMjM0")!.versions.map((version) => version.n)).toEqual([2, 5, 9]);
    expect(pages.get("art_Qm9hcmQxMjM0")!.window).toEqual({ open: true, bounds: { x: 40, y: 60, width: 420, height: 320 } });
    expect(store.get("art_Q3B1MTIzNDU2")!.refresh).toMatchObject({ state: "paused", failures: 3 });
    expect(JSON.parse(readFileSync(sources, "utf8")).pages.art_Qm9hcmQxMjM0.versions["2"].value).toEqual({ open: 3 });
  });

  it("is idempotent, and an interrupted move resumes without a second copy", () => {
    const { file, sources, pages, expected, open } = setup();
    // Recreate a stop after the registry save and before the sidecar write.
    const first = expected[0]!.artifact.id;
    migrateStoredArtifacts({ file, sources, pages });
    renameSync(`${file}.moved`, file);
    unlinkSync(sources);
    const again = migrateStoredArtifacts({ file, sources, pages });
    expect(again.moved).toEqual([]);
    expect(again.present.sort()).toEqual(expected.map((entry) => entry.artifact.id).sort());
    expect(pages.list(undefined).filter((page) => page.id === first)).toHaveLength(1);
    // and with nothing left to move, nothing is read or written
    expect(migrateStoredArtifacts({ file, sources, pages })).toEqual({ moved: [], present: [], left: [] });
    const recovered = open();
    expect(recovered.all()).toHaveLength(expected.length);
    for (const { artifact, versions } of expected) {
      expect({ ...recovered.get(artifact.id)! }).toEqual(artifact);
      expect(recovered.versions(artifact.id)).toEqual(versions);
    }
  });

  it("keeps both files when their stored content cannot be read", () => {
    const { file, sources, pages, open } = setup();
    const malformed = "{";
    writeFileSync(sources, malformed);
    expect(open).toThrow(SyntaxError);
    expect(() => migrateStoredArtifacts({ file, sources, pages })).toThrow(SyntaxError);
    expect(readFileSync(sources, "utf8")).toBe(malformed);
    expect(existsSync(file)).toBe(true);
    expect(existsSync(`${file}.moved`)).toBe(false);
    expect(pages.list(undefined)).toEqual([]);

    unlinkSync(sources);
    writeFileSync(file, malformed);
    expect(() => migrateStoredArtifacts({ file, sources, pages })).toThrow(SyntaxError);
    expect(readFileSync(file, "utf8")).toBe(malformed);
    expect(existsSync(sources)).toBe(false);
  });

  it("leaves an artifact the registry cannot hold where it was, read beside the pages and never twice", () => {
    const { dir, file, sources, pages, open } = setup();
    const long = `art_${"x".repeat(60)}`;
    const shaped = { ...REAL_SHAPED, artifacts: [...REAL_SHAPED.artifacts, { ...REAL_SHAPED.artifacts[2], id: long }] };
    writeFileSync(file, JSON.stringify(shaped), { mode: 0o600 });
    const report = migrateStoredArtifacts({ file, sources, pages });
    expect(report.left).toEqual([long]);
    expect(report.moved).toHaveLength(3);
    expect(existsSync(file)).toBe(true);
    const joined = joinArtifactStores(open(), createArtifactStore({ file: join(dir, "artifacts.json") }));
    expect(joined.all().map((artifact) => artifact.id).sort()).toEqual([...REAL_SHAPED.artifacts.map((artifact) => artifact.id), long].sort());
  });
});
