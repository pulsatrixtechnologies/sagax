// A page's declared data on an interval (#6378): the person's schedule
// runs whether or not the page is open, with their own rights and their own
// recorded answers; the last run and the last error are kept on the page.
import { describe, expect, it, vi } from "vitest";

import { createPageDataRefresh, pageDataRefreshErrorText, pageDataRefreshRecord, type PageDataRefreshDeps, type PageDataRefreshTarget } from "./page-data-refresh.ts";

const NOW = 1_800_000_000_000;

let now = NOW;
function target(over: Partial<PageDataRefreshTarget> = {}): PageDataRefreshTarget {
  return { id: "page-1", dataRefresh: null, person: "person-a", version: 1, botId: "bot-a", active: true, declared: ["team-board"], auth: { kind: "session", session: { id: "s" }, via: "cookie", scopes: ["client"] }, ...over };
}

function world(options: { targets?: PageDataRefreshTarget[]; orgRule?: PageDataRefreshDeps["orgRule"]; allowed?: () => boolean; read?: PageDataRefreshDeps["read"]; timeoutMs?: number } = {}) {
  const pages = options.targets ?? [target()];
  const saved = new Map<string, PageDataRefreshTarget["dataRefresh"]>();
  const runs: Array<{ name: string; pageId: string; botId: string }> = [];
  const changes: Array<{ kind: "settings" | "run"; pageId: string }> = [];
  const deps: PageDataRefreshDeps = {
    targets: () => pages.map((page) => ({ ...page, dataRefresh: saved.get(page.id) ?? page.dataRefresh })),
    save: (pageId, record) => { saved.set(pageId, record); },
    orgRule: options.orgRule ?? (() => "none"),
    allowed: options.allowed ?? (() => true),
    read: options.read ?? (async (_auth, input) => { runs.push(input); return { value: { ok: true } }; }),
    onChange: (change) => { changes.push(change); },
    now: () => now,
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  };
  const refresh = createPageDataRefresh(deps);
  return { refresh, saved, runs, changes, pages };
}

describe("page data refresh (#6378)", () => {
  it("runs the declared reads on the interval, whether or not the page is open, as the person", async () => {
    const { refresh, runs, changes } = world();
    expect(refresh.set("page-1", 600)).toMatchObject({ enabled: true, intervalSeconds: 600 });
    await refresh.tick();
    expect(runs).toEqual([{ name: "team-board", pageId: "page-1", botId: "bot-a" }]);
    expect(changes.at(-1)).toMatchObject({ kind: "run", pageId: "page-1" });
    // not due again before its interval has passed
    now += 599_000;
    await refresh.tick();
    expect(runs).toHaveLength(1);
    now += 2_000;
    await refresh.tick();
    expect(runs).toHaveLength(2);
  });

  it("stores the last run and clears the last error after a run that goes well", async () => {
    let fail = true;
    const { refresh, saved } = world({
      read: async (_auth, input) => {
        if (fail) throw new Error("GitHub is down, token=abc123456789");
        return { value: input.name };
      },
    });
    refresh.set("page-1", 60);
    await refresh.tick();
    expect(saved.get("page-1")).toMatchObject({ enabled: true, intervalSeconds: 60, waiting: false });
    expect(saved.get("page-1")!.error).toContain("GitHub is down");
    expect(saved.get("page-1")!.error).not.toContain("abc123456789");
    fail = false;
    now += 61_000;
    await refresh.tick();
    expect(saved.get("page-1")!.error).toBe("");
    expect(saved.get("page-1")!.at).toBe(now);
  });

  it("applies the organization's Deny as an error, never as a read", async () => {
    const { refresh, runs, saved } = world({ orgRule: () => "deny" });
    refresh.set("page-1", 60);
    await refresh.tick();
    expect(runs).toEqual([]);
    expect(saved.get("page-1")!.error.length).toBeGreaterThan(0);
  });

  it("waits for the person's answer on Ask first, and reads it once they allowed it", async () => {
    const answer = { value: false };
    const { refresh, saved, runs } = world({
      targets: [target({ dataRefresh: { enabled: true, intervalSeconds: 60, at: 0, waiting: false, error: "" } })],
      orgRule: () => "ask",
      allowed: () => answer.value,
    });
    await refresh.tick();
    expect(runs).toEqual([]);
    expect(saved.get("page-1")!.waiting).toBe(true);
    // no card is opened for a person who is not there: the record waits
    answer.value = true;
    now += 61_000;
    await refresh.tick();
    expect(runs).toEqual([{ name: "team-board", pageId: "page-1", botId: "bot-a" }]);
    expect(saved.get("page-1")!.waiting).toBe(false);
    expect(saved.get("page-1")!.error).toBe("");
  });

  it("turns the schedule off, and refuses a number out of the artifacts' bounds", async () => {
    const { refresh, runs, saved } = world();
    expect(refresh.set("page-1", 10)).toBeNull();
    expect(refresh.set("page-1", 90_000)).toBeNull();
    expect(refresh.set("page-1", "60" as unknown as number)).toBeNull();
    refresh.set("page-1", 60);
    await refresh.tick();
    expect(runs).toHaveLength(1);
    expect(refresh.set("page-1", null)).toMatchObject({ enabled: false });
    await refresh.tick();
    expect(runs).toHaveLength(1);
    expect(saved.get("page-1")).toMatchObject({ enabled: false });
  });

  it("does not run a page that is not readable, nor one with nothing declared", async () => {
    const { refresh, runs } = world({ targets: [target({ active: false }), target({ id: "page-2", declared: [] }), target({ id: "page-3", auth: null })] });
    refresh.set("page-1", 60);
    refresh.set("page-2", 60);
    refresh.set("page-3", 60);
    await refresh.tick();
    expect(runs).toEqual([]);
  });

  it("runs two pages at most at once, the oldest first", async () => {
    const started: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { refresh } = world({
      targets: [target({ id: "page-a1", dataRefresh: { enabled: true, intervalSeconds: 60, at: 0, waiting: false, error: "" } }), target({ id: "page-b2", dataRefresh: { enabled: true, intervalSeconds: 60, at: 10, waiting: false, error: "" } }), target({ id: "page-c3", dataRefresh: { enabled: true, intervalSeconds: 60, at: 20, waiting: false, error: "" } })],
      read: async (_auth, input) => { started.push(input.pageId); await gate; return null; },
    });
    const pass = refresh.tick();
    await vi.waitFor(() => expect(started).toEqual(["page-a1", "page-b2"]));
    release();
    await pass;
    expect(started).toEqual(["page-a1", "page-b2"]);
    // the next pass runs the last one
    await refresh.tick();
    expect(started).toEqual(["page-a1", "page-b2", "page-c3"]);
  });

  it("refuses a read that takes longer than its limit, and keeps going", async () => {
    let started = 0;
    const { refresh, saved } = world({
      targets: [target({ dataRefresh: { enabled: true, intervalSeconds: 60, at: 0, waiting: false, error: "" } })],
      timeoutMs: 20,
      read: async () => { started += 1; await new Promise((resolve) => setTimeout(resolve, 200)); return null; },
    });
    await refresh.tick();
    expect(started).toBe(1);
    expect(saved.get("page-1")!.error.length).toBeGreaterThan(0);
  });

  it("keeps the record the refresher wrote when the person only changes the interval", async () => {
    const { refresh, saved } = world({ targets: [target({ dataRefresh: { enabled: true, intervalSeconds: 60, at: 5, waiting: false, error: "an error" } })] });
    await refresh.tick();
    expect(saved.get("page-1")).toMatchObject({ at: now, error: "" });
    refresh.set("page-1", 120);
    expect(saved.get("page-1")).toMatchObject({ enabled: true, intervalSeconds: 120, at: now, error: "" });
  });
});

describe("page data refresh records (#6378)", () => {
  it("reads an unusable stored schedule as never set, and an out-of-bounds number as the default", () => {
    expect(pageDataRefreshRecord(null)).toBeNull();
    expect(pageDataRefreshRecord("x")).toBeNull();
    expect(pageDataRefreshRecord({ enabled: true, intervalSeconds: 5 })).toMatchObject({ enabled: true, intervalSeconds: 600 });
    expect(pageDataRefreshRecord({ enabled: true, intervalSeconds: 60, at: -3, waiting: true, error: "e".repeat(300) })).toMatchObject({ at: 0, waiting: true, error: "e".repeat(200) });
  });

  it("masks a secret-shaped error and cuts it to one short line", () => {
    const text = pageDataRefreshErrorText(`token=sk-abcdefghijklmnopqrstuvwxyz0123456789 and\nmore ${"x".repeat(300)}`);
    expect(text).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");
    expect(text.length).toBeLessThanOrEqual(200);
    expect(text).not.toContain("\n");
  });
});