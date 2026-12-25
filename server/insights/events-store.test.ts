import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LogReader, registerSealedLog, sealLogLines } from "../encryption/content-at-rest.ts";
import { WORKSPACE_OWNER } from "../encryption/content-keys.ts";
import { closeMessageDb, configureContentEncryption } from "../messages/message-db.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import {
  appendInsightEvent,
  bindProductInsightsEnabled,
  eventsFileFor,
  insightTimeOf,
  INSIGHT_RETENTION_DAYS,
  parseInsightEventRow,
  productInsightsActivationNotice,
  purgeInsightEvents,
} from "./events-store.ts";

const dirs: string[] = [];
function tempDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "insights-events-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) removeTempDir(dir);
  bindProductInsightsEnabled(() => false);
});

const at = (text: string) => new Date(text);
const row = (overrides: Record<string, unknown> = {}) => ({
  n: "feature.used",
  t: "2026-12-20T14:35:00.000Z",
  b: "b1",
  x: "sess-1",
  ...overrides,
});

describe("the event row schema is strict (C1)", () => {
  it("refuses a field outside the catalog: person, thread, text", () => {
    expect(parseInsightEventRow(row({ principalId: "p1" }))).toBeNull();
    expect(parseInsightEventRow(row({ threadId: "t1" }))).toBeNull();
    expect(parseInsightEventRow(row({ email: "a@b.test" }))).toBeNull();
    expect(parseInsightEventRow(row({ text: "hello" }))).toBeNull();
    expect(parseInsightEventRow(row({ message: "hello" }))).toBeNull();
  });

  it("refuses an exact time: only the 5-minute edge is a time", () => {
    expect(parseInsightEventRow(row({ t: "2026-12-20T14:37:23.000Z" }))).toBeNull();
    expect(parseInsightEventRow(row({ t: "2026-12-20T14:35:59.999Z" }))).toBeNull();
    expect(parseInsightEventRow(row())).not.toBeNull();
  });

  it("refuses a surface outside the enumeration and a missing name or token", () => {
    expect(parseInsightEventRow(row({ s: "laptop-42" }))).toBeNull();
    expect(parseInsightEventRow(row({ s: "desktop" }))).not.toBeNull();
    expect(parseInsightEventRow(row({ n: "" }))).toBeNull();
    expect(parseInsightEventRow(row({ x: "" }))).toBeNull();
  });

  it("keeps the catalog payload small", () => {
    expect(parseInsightEventRow(row({ d: { kind: "settings" } }))).not.toBeNull();
    const wide: Record<string, number> = {};
    for (let i = 0; i < 13; i += 1) wide[`k${i}`] = 1;
    expect(parseInsightEventRow(row({ d: wide }))).toBeNull();
    expect(parseInsightEventRow(row({ d: { text: "x".repeat(600) } }))).toBeNull();
    expect(parseInsightEventRow(row({ d: { at: "2026-12-20T14:37:23.000Z" } }))).not.toBeNull();
  });
});

describe("the stored time is floored to 5 minutes (C2)", () => {
  it("rounds down the instant it is given", () => {
    expect(insightTimeOf(at("2026-12-20T14:37:23Z"))).toBe("2026-12-20T14:35:00.000Z");
    expect(insightTimeOf(at("2026-12-20T14:40:00Z"))).toBe("2026-12-20T14:40:00.000Z");
    expect(insightTimeOf(at("2026-12-20T14:34:59Z"))).toBe("2026-12-20T14:30:00.000Z");
  });

  it("writes the rounded time, never the exact one", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    const written = await appendInsightEvent(dir, row({ t: "2026-12-20T14:37:23.123Z" }));
    expect(written).toBe(true);
    const stored = JSON.parse(readFileSync(eventsFileFor(dir, at("2026-12-20")), "utf8").trim());
    expect(stored.t).toBe("2026-12-20T14:35:00.000Z");
  });
});

describe("raw rows are purged after 7 days (P3)", () => {
  it("rewrites the month file without the old rows", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    const now = at("2026-12-20T12:00:00.000Z");
    const old = new Date(now.getTime() - (INSIGHT_RETENTION_DAYS + 1) * 24 * 60 * 60_000);
    const fresh = new Date(now.getTime() - 24 * 60 * 60_000);
    expect(await appendInsightEvent(dir, row({ n: "turn.stopped", t: insightTimeOf(old) }))).toBe(true);
    expect(await appendInsightEvent(dir, row({ t: insightTimeOf(fresh) }))).toBe(true);
    expect(await purgeInsightEvents(dir, now)).toBe(1);
    const lines = readFileSync(eventsFileFor(dir, now), "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    const remaining = JSON.parse(lines[0]!);
    expect(remaining.n).toBe("feature.used");
    // the purge is watched by the age of the oldest event left
    expect(now.getTime() - Date.parse(remaining.t)).toBeLessThanOrEqual(INSIGHT_RETENTION_DAYS * 24 * 60 * 60_000);
  });

  it("still purges the month files of the earlier folder", async () => {
    const dir = tempDataDir();
    const now = at("2026-12-20T12:00:00.000Z");
    const file = join(dir, "events", "2026-12.jsonl");
    mkdirSync(join(dir, "events"), { recursive: true });
    const line = (days: number) => JSON.stringify(row({ t: insightTimeOf(new Date(now.getTime() - days * 24 * 60 * 60_000)) }));
    writeFileSync(file, `${line(9)}\n${line(1)}\n`);
    writeFileSync(join(dir, "events", "t1.ndjson"), "{}\n");
    expect(await purgeInsightEvents(dir, now)).toBe(1);
    expect(readFileSync(file, "utf8")).toBe(`${line(1)}\n`);
    expect(readFileSync(join(dir, "events", "t1.ndjson"), "utf8")).toBe("{}\n");
  });

  it("purges again after a rewrite: the second pass still sees the rows", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    const now = at("2026-12-20T12:00:00.000Z");
    const old = new Date(now.getTime() - (INSIGHT_RETENTION_DAYS + 1) * 24 * 60 * 60_000);
    // two fresh rows, then a blank line inserted between them by hand: a
    // purge rewrite never produces a blank line, so the blank can only be
    // in the file when readMonthRows keeps its slot (rows.push(null)), or
    // the rows shift against the file's lines and the wrong one drops
    expect(await appendInsightEvent(dir, row({ n: "turn.stopped", t: insightTimeOf(now) }))).toBe(true);
    expect(await appendInsightEvent(dir, row({ n: "answer.copied", t: insightTimeOf(now) }))).toBe(true);
    const file = eventsFileFor(dir, now);
    const [first, second] = readFileSync(file, "utf8").trim().split("\n");
    writeFileSync(file, `${first}\n\n${second}\n`);
    // a row that aged past the retention, appended after the blank line
    expect(await appendInsightEvent(dir, row({ n: "feature.used", t: insightTimeOf(old) }))).toBe(true);
    expect(await purgeInsightEvents(dir, now)).toBe(1);
    const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
    expect(lines).toHaveLength(2);
    expect(lines.map((line) => JSON.parse(line).n)).toEqual(["turn.stopped", "answer.copied"]);
  });

  it("leaves a file with nothing old alone", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    const now = at("2026-12-20T12:00:00.000Z");
    await appendInsightEvent(dir, row({ t: insightTimeOf(new Date(now.getTime() - 60 * 60_000)) }));
    const before = readFileSync(eventsFileFor(dir, now), "utf8");
    expect(await purgeInsightEvents(dir, now)).toBe(0);
    expect(readFileSync(eventsFileFor(dir, now), "utf8")).toBe(before);
  });

  it("drops a sealed row 9 days old and keeps a fresh one", async () => {
    const dir = tempDataDir();
    const previousKey = process.env.SAGAX_MCP_OAUTH_KEY;
    process.env.SAGAX_MCP_OAUTH_KEY = "cd".repeat(32);
    configureContentEncryption({
      mode: "on",
      autoMigrate: false,
      resolveBotOwner: () => WORKSPACE_OWNER,
      resolveOwner: () => ({ owner: WORKSPACE_OWNER, confidential: false }),
    });
    const eventsDir = join(dir, "insights");
    registerSealedLog({
      id: "insights-fixture",
      dir: eventsDir,
      scope: () => ({ owner: WORKSPACE_OWNER }),
      projection: (record) => ({ n: record.n, t: record.t }),
    });
    try {
      const now = at("2026-12-20T12:00:00.000Z");
      const oldAt = insightTimeOf(new Date(now.getTime() - 9 * 24 * 60 * 60_000));
      const freshAt = insightTimeOf(new Date(now.getTime() - 24 * 60 * 60_000));
      const file = eventsFileFor(dir, now);
      mkdirSync(eventsDir, { recursive: true });
      // Several rows in one block, as the at-rest migration writes them:
      // the sealed text sits on the block's last line, the clear time with it.
      const oldRows = [0, 1, 2].map((i) => ({ n: "turn.stopped", t: oldAt, b: "b1", x: `old-${i}` }));
      const freshRows = [0, 1].map((i) => ({ n: "feature.used", t: freshAt, b: "b1", x: `fresh-${i}` }));
      const seal = (records: typeof oldRows) => sealLogLines(file, records, records.map((item) => JSON.stringify(item)), 8);
      const sealedOld = seal(oldRows);
      const sealedFresh = seal(freshRows);
      expect(sealedOld).toHaveLength(3);
      expect(sealedOld[0]).not.toContain(oldAt);
      expect(sealedOld[2]).toContain(oldAt);
      expect(sealedFresh).toHaveLength(2);
      expect(sealedFresh[1]).toContain(freshAt);
      writeFileSync(file, `${[...sealedOld, ...sealedFresh].join("\n")}\n`);
      const sealed = readFileSync(file, "utf8");
      expect(sealed).not.toContain("old-0");
      expect(sealed).not.toContain("fresh-0");
      expect(await purgeInsightEvents(dir, now)).toBe(3);
      const left = readFileSync(file, "utf8").trim().split("\n");
      expect(left).toHaveLength(2);
      expect(readFileSync(file, "utf8")).not.toContain(oldAt);
      const reader = new LogReader(file);
      expect(reader.at(left, 0)).toMatchObject({ n: "feature.used", t: freshAt, x: "fresh-0" });
      expect(reader.at(left, 1)).toMatchObject({ n: "feature.used", t: freshAt, x: "fresh-1" });
    } finally {
      configureContentEncryption({ mode: "off", autoMigrate: false });
      if (previousKey === undefined) delete process.env.SAGAX_MCP_OAUTH_KEY;
      else process.env.SAGAX_MCP_OAUTH_KEY = previousKey;
      closeMessageDb();
    }
  });
});

describe("the flag gates every write", () => {
  it("writes nothing while it is off: no row, no directory, no file", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => false);
    expect(await appendInsightEvent(dir, row())).toBe(false);
    expect(existsSync(join(dir, "insights"))).toBe(false);
  });

  it("refuses a row with a field outside the catalog even when enabled", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    expect(await appendInsightEvent(dir, row({ threadId: "t1" }))).toBe(false);
    expect(existsSync(join(dir, "insights"))).toBe(false);
  });
});

describe("the activation notice", () => {
  it("says what is measured and that a person is never judged (C8)", () => {
    const notice = productInsightsActivationNotice();
    expect(notice.kind).toBe("notice");
    expect(notice.body).toContain("never identify a person");
    expect(notice.body).toContain("7 days");
  });
});