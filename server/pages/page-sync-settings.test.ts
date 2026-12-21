// Page sync settings (#8597, lot 2 of #6453): the settings round-trip from
// disk, the defaults match #6453 (no repository until set, no page synced
// until switched on, records stay out), and one person's settings are never
// another's.
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { DEFAULT_PAGE_SYNC_CHOICE, PageSyncSettings } from "./page-sync-settings.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) removeTempDir(dir); });

const dir = (): string => {
  const d = mkdtempSync(join(tmpdir(), "sagax-page-sync-"));
  dirs.push(d);
  return d;
};

const PAGE = "page-alpha-1";
const OTHER_PAGE = "page-beta-2";

describe("PageSyncSettings", () => {
  it("starts unset with the defaults of #6453", () => {
    const settings = new PageSyncSettings(dir());
    expect(settings.repository("alice")).toBeNull();
    expect(settings.pageChoice("alice", PAGE)).toEqual(DEFAULT_PAGE_SYNC_CHOICE);
    expect(DEFAULT_PAGE_SYNC_CHOICE).toEqual({ synced: false, includeRecords: false });
  });

  it("round-trips the repository and the per-page choices through the disk", () => {
    const d = dir();
    const first = new PageSyncSettings(d);
    expect(first.setRepository("alice", "alice/sample-pages")).toEqual({ ok: true });
    expect(first.setPageChoice("alice", PAGE, { synced: true })).toEqual({ ok: true, choice: { synced: true, includeRecords: false } });
    expect(first.setPageChoice("alice", PAGE, { includeRecords: true }).ok).toBe(true);
    expect(first.setPageChoice("alice", OTHER_PAGE, { synced: true, includeRecords: false }).ok).toBe(true);

    // a fresh store over the same folder reads the same settings back
    const second = new PageSyncSettings(d);
    expect(second.get("alice")).toEqual({
      repository: "alice/sample-pages",
      pages: {
        [PAGE]: { synced: true, includeRecords: true },
        [OTHER_PAGE]: { synced: true, includeRecords: false },
      },
    });

    // the file holds only what was chosen: the page back at its defaults is
    // dropped
    second.setPageChoice("alice", OTHER_PAGE, { synced: false });
    const kept = JSON.parse(readFileSync(join(d, "alice.json"), "utf8"));
    expect(kept.pages[PAGE]).toEqual({ synced: true, includeRecords: true });
    expect(kept.pages[OTHER_PAGE]).toBeUndefined();
    expect(second.pageChoice("alice", OTHER_PAGE)).toEqual(DEFAULT_PAGE_SYNC_CHOICE);
  });

  it("keeps one person's settings away from the next", () => {
    const settings = new PageSyncSettings(dir());
    settings.setRepository("alice", "alice/sample-pages");
    settings.setPageChoice("alice", PAGE, { synced: true });
    expect(settings.repository("bob")).toBeNull();
    expect(settings.pageChoice("bob", PAGE)).toEqual(DEFAULT_PAGE_SYNC_CHOICE);
    expect(settings.get("bob").pages).toEqual({});
  });

  it("refuses a repository that is not owner/name and a page it does not know", () => {
    const settings = new PageSyncSettings(dir());
    expect(settings.setRepository("alice", "not-a-repository")).toMatchObject({ ok: false, status: 400 });
    expect(settings.setRepository("alice", null)).toEqual({ ok: true });
    expect(settings.setPageChoice("alice", "short", { synced: true })).toMatchObject({ ok: false, status: 400 });
  });

  it("clears the repository and forgets the person", () => {
    const d = dir();
    const settings = new PageSyncSettings(d);
    settings.setRepository("alice", "alice/sample-pages");
    expect(existsSync(join(d, "alice.json"))).toBe(true);
    settings.setRepository("alice", null);
    expect(settings.repository("alice")).toBeNull();
    settings.forget("alice");
    expect(existsSync(join(d, "alice.json"))).toBe(false);
    expect(new PageSyncSettings(d).repository("alice")).toBeNull();
  });

  // Windows emulates chmod: stat always reports 0666 there, so the mode is
  // only checkable where the file system keeps it.
  it.skipIf(process.platform === "win32")("keeps each person's file at mode 0600", () => {
    const d = dir();
    new PageSyncSettings(d).setRepository("alice", "alice/sample-pages");
    expect(statSync(join(d, "alice.json")).mode & 0o777).toBe(0o600);
  });
});