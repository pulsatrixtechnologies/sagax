import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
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

  it("purges the rows of the new client names like the others", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    const now = at("2026-12-20T12:00:00.000Z");
    const old = new Date(now.getTime() - (INSIGHT_RETENTION_DAYS + 1) * 24 * 60 * 60_000);
    const fresh = new Date(now.getTime() - 24 * 60 * 60_000);
    expect(await appendInsightEvent(dir, row({ n: "answer.shared", t: insightTimeOf(old) }))).toBe(true);
    expect(await appendInsightEvent(dir, row({ n: "action.taken", t: insightTimeOf(old) }))).toBe(true);
    expect(await appendInsightEvent(dir, row({ n: "answer.shared", t: insightTimeOf(fresh) }))).toBe(true);
    expect(await purgeInsightEvents(dir, now)).toBe(2);
    const lines = readFileSync(eventsFileFor(dir, now), "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!).n).toBe("answer.shared");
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

  it("removes a temporary file a stopped purge left behind (#10768)", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    const now = at("2026-12-20T12:00:00.000Z");
    const old = new Date(now.getTime() - (INSIGHT_RETENTION_DAYS + 1) * 24 * 60 * 60_000);
    const fresh = new Date(now.getTime() - 24 * 60 * 60_000);
    expect(await appendInsightEvent(dir, row({ n: "turn.stopped", t: insightTimeOf(old) }))).toBe(true);
    expect(await appendInsightEvent(dir, row({ n: "feature.used", t: insightTimeOf(fresh) }))).toBe(true);
    const file = eventsFileFor(dir, now);
    // a purge stopped after its temporary file is written but before the rename
    // leaves a sibling that is not a month file; the next purge removes it
    const temp = join(dir, "insights", `${Date.now()}.${process.pid}.tmp`);
    writeFileSync(temp, "leftover\n");
    expect(existsSync(temp)).toBe(true);
    expect(await purgeInsightEvents(dir, now)).toBe(1);
    // the fresh row is kept, the old one dropped, and no file but the month file is left
    const left = readFileSync(file, "utf8").trim().split("\n");
    expect(left).toHaveLength(1);
    expect(JSON.parse(left[0]!).n).toBe("feature.used");
    expect(existsSync(temp)).toBe(false);
    expect(readdirSync(join(dir, "insights"))).toEqual(["2026-12.jsonl"]);
  });

  it("removes a torn sibling left by a purge stopped mid-rewrite (#10768)", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    const now = at("2026-12-20T12:00:00.000Z");
    const old = new Date(now.getTime() - (INSIGHT_RETENTION_DAYS + 1) * 24 * 60 * 60_000);
    const fresh = new Date(now.getTime() - 24 * 60 * 60_000);
    expect(await appendInsightEvent(dir, row({ n: "turn.stopped", t: insightTimeOf(old) }))).toBe(true);
    expect(await appendInsightEvent(dir, row({ n: "feature.used", t: insightTimeOf(fresh) }))).toBe(true);
    const file = eventsFileFor(dir, now);
    // the month file is whole (as the purge writes it: one fresh row) while a
    // temporary sibling holds the rows the purge kept, as when a rewrite is
    // stopped after the temporary file is written and before the rename
    const eventsDir = join(dir, "insights");
    const temp = join(eventsDir, `${Date.now()}.${process.pid}.tmp`);
    writeFileSync(temp, `${JSON.stringify({ n: "turn.stopped", t: insightTimeOf(old), b: "b1", x: "old-0" })}\n`);
    writeFileSync(file, `${JSON.stringify({ n: "feature.used", t: insightTimeOf(fresh), b: "b1", x: "fresh-0" })}\n`);
    // the next purge removes the leftover and keeps the fresh row
    expect(await purgeInsightEvents(dir, now)).toBe(0);
    expect(readdirSync(eventsDir)).toEqual(["2026-12.jsonl"]);
    const left = readFileSync(file, "utf8").trim().split("\n");
    expect(left).toHaveLength(1);
    expect(JSON.parse(left[0]!).x).toBe("fresh-0");
  });

  it("sweeps the earlier folder too and leaves a non-month file alone (#10768)", async () => {
    const dir = tempDataDir();
    const now = at("2026-12-20T12:00:00.000Z");
    const eventsDir = join(dir, "events");
    mkdirSync(eventsDir, { recursive: true });
    // a stopped purge left a temporary here as well; the sweep removes it and
    // leaves the folder's other files untouched
    writeFileSync(join(eventsDir, "t1.ndjson"), "{}\n");
    const temp = join(eventsDir, `${Date.now()}.${process.pid}.tmp`);
    writeFileSync(temp, "leftover\n");
    expect(await purgeInsightEvents(dir, now)).toBe(0);
    expect(existsSync(temp)).toBe(false);
    expect(readFileSync(join(eventsDir, "t1.ndjson"), "utf8")).toBe("{}\n");
  });

  it("drops only the old sealed block beside a torn placeholder or a fresh block", async () => {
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
      // A torn write left only the first placeholder of a different block.
      const torn = seal(freshRows)[0]!;
      expect(torn).not.toBe(sealedOld[0]);
      writeFileSync(file, [torn, ...sealedOld, ""].join("\n"));
      expect(await purgeInsightEvents(dir, now)).toBe(3);
      expect(readFileSync(file, "utf8")).toBe(`${torn}\n`);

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

  /** A data folder whose insight rows are sealed under the workspace's key, as on a server with encryption on. */
  async function withSealedRows(run: (dir: string, eventsDir: string) => Promise<void>): Promise<void> {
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
    mkdirSync(eventsDir, { recursive: true });
    try {
      await run(dir, eventsDir);
    } finally {
      configureContentEncryption({ mode: "off", autoMigrate: false });
      if (previousKey === undefined) delete process.env.SAGAX_MCP_OAUTH_KEY;
      else process.env.SAGAX_MCP_OAUTH_KEY = previousKey;
      closeMessageDb();
    }
  }
  const now = at("2026-12-20T12:00:00.000Z");
  const daysAgo = (days: number) => insightTimeOf(new Date(now.getTime() - days * 24 * 60 * 60_000));
  const sealedTogether = (file: string, records: Array<Record<string, unknown>>) => sealLogLines(file, records, records.map((item) => JSON.stringify(item)), 8);
  /** The clear part of a block's last line: how many rows it holds and what it shows of each. */
  const clearOf = (line: string) => JSON.parse(line) as { n: number; p: Array<{ n: string; t: string }> };

  it("writes a sealed block of mixed ages again without its old rows (#10638)", async () => {
    await withSealedRows(async (dir) => {
      const oldAt = daysAgo(9);
      const freshAt = daysAgo(1);
      const file = eventsFileFor(dir, now);
      // one block, as the at-rest migration gathers rows: two old, then two fresh
      const block = sealedTogether(file, [
        { n: "turn.stopped", t: oldAt, b: "b1", x: "old-0" },
        { n: "turn.stopped", t: oldAt, b: "b1", x: "old-1" },
        { n: "feature.used", t: freshAt, b: "b1", x: "fresh-0" },
        { n: "feature.used", t: freshAt, b: "b1", x: "fresh-1" },
      ]);
      expect(block).toHaveLength(4);
      expect(clearOf(block[3]!).n).toBe(4);
      writeFileSync(file, `${block.join("\n")}\n`);
      expect(await purgeInsightEvents(dir, now)).toBe(2);
      const text = readFileSync(file, "utf8");
      const left = text.trim().split("\n");
      expect(left).toHaveLength(2);
      // nothing of the old rows stays: not their clear time, not their sealed text
      expect(text).not.toContain(oldAt);
      expect(text).not.toContain(block[3]!.slice(0, 40));
      expect(clearOf(left[1]!)).toMatchObject({ n: 2, p: [{ n: "feature.used", t: freshAt }, { n: "feature.used", t: freshAt }] });
      const reader = new LogReader(file, undefined, { fromDisk: true });
      expect(reader.at(left, 0)).toEqual({ n: "feature.used", t: freshAt, b: "b1", x: "fresh-0" });
      expect(reader.at(left, 1)).toEqual({ n: "feature.used", t: freshAt, b: "b1", x: "fresh-1" });
      // a second pass finds nothing more, and a week later the rest goes
      expect(await purgeInsightEvents(dir, now)).toBe(0);
      expect(readFileSync(file, "utf8")).toBe(text);
      expect(await purgeInsightEvents(dir, new Date(now.getTime() + 7 * 24 * 60 * 60_000))).toBe(2);
      expect(readFileSync(file, "utf8")).toBe("");
    });
  });

  it("keeps the fresh rows of a block whose last row is the old one (#10638)", async () => {
    await withSealedRows(async (dir) => {
      const oldAt = daysAgo(8);
      const freshAt = daysAgo(2);
      const file = eventsFileFor(dir, now);
      // the old row last: its line is the one that holds the sealed text of them all
      const block = sealedTogether(file, [
        { n: "feature.used", t: freshAt, b: "b1", x: "fresh-0" },
        { n: "turn.stopped", t: oldAt, b: "b1", x: "old-0" },
        { n: "feature.used", t: freshAt, b: "b1", x: "fresh-1" },
        { n: "turn.stopped", t: oldAt, b: "b1", x: "old-1" },
      ]);
      const plainBefore = JSON.stringify({ n: "answer.copied", t: daysAgo(10), x: "plain-old" });
      const plainAfter = JSON.stringify({ n: "answer.copied", t: daysAgo(0), x: "plain-fresh" });
      writeFileSync(file, `${[plainBefore, ...block, plainAfter].join("\n")}\n`);
      expect(await purgeInsightEvents(dir, now)).toBe(3);
      const text = readFileSync(file, "utf8");
      const left = text.trim().split("\n");
      expect(left).toHaveLength(3);
      expect(text).not.toContain(oldAt);
      const reader = new LogReader(file, undefined, { fromDisk: true });
      expect(reader.all(left)).toEqual([
        { n: "feature.used", t: freshAt, b: "b1", x: "fresh-0" },
        { n: "feature.used", t: freshAt, b: "b1", x: "fresh-1" },
        { n: "answer.copied", t: daysAgo(0), x: "plain-fresh" },
      ]);
    });
  });

  it("keeps whole a mixed block that does not open here, and drops it once every row is old (#10638)", async () => {
    await withSealedRows(async (dir) => {
      const oldAt = daysAgo(9);
      const freshAt = daysAgo(1);
      const file = eventsFileFor(dir, now);
      const block = sealedTogether(file, [
        { n: "turn.stopped", t: oldAt, b: "b1", x: "old-0" },
        { n: "feature.used", t: freshAt, b: "b1", x: "fresh-0" },
      ]);
      // sealed under a key this launch does not hold
      const keyId = /"sealed":"([^:"]+):/.exec(block[1]!)![1]!;
      const locked = [block[0]!, block[1]!.replace(`"sealed":"${keyId}:`, `"sealed":"${"0".repeat(keyId.length)}:`)];
      const text = `${locked.join("\n")}\n`;
      writeFileSync(file, text);
      // it cannot be written again without the old row: nothing is cut out of it, the fresh row is not lost
      expect(await purgeInsightEvents(dir, now)).toBe(0);
      expect(readFileSync(file, "utf8")).toBe(text);
      // every row past 7 days: the block goes whole, no key needed
      expect(await purgeInsightEvents(dir, new Date(now.getTime() + 7 * 24 * 60 * 60_000))).toBe(2);
      expect(readFileSync(file, "utf8")).toBe("");
    });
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