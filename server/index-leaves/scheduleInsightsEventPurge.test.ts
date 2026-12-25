// The 7-day retention sweep (D-20261220-095, P3): the scheduled purge runs
// at launch and again on its interval, and removes only the rows past the
// retention (server/insights/events-store.ts owns the rule).
import { mkdtempSync, readFileSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeTempDir } from "../testing/cleanup.ts";
import { appendInsightEvent, bindProductInsightsEnabled } from "../insights/events-store.ts";
import { scheduleInsightsEventPurge } from "./scheduleInsightsEventPurge.ts";

const dirs: string[] = [];
const tempDataDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "insights-purge-"));
  dirs.push(dir);
  bindProductInsightsEnabled(() => true);
  return dir;
};
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const monthText = (dir: string): string => {
  const monthDir = join(dir, "insights");
  if (!existsSync(monthDir)) return "";
  return readdirSync(monthDir).filter((name) => /^\d{4}-\d{2}\.jsonl$/.test(name))
    .map((name) => readFileSync(join(monthDir, name), "utf8")).join("\n");
};
/** A row the retention already passed: `days` old, floored like the store. */
const oldRow = (days: number, n: string): Record<string, unknown> => ({
  n,
  t: new Date(Date.now() - days * 24 * 60 * 60_000).toISOString(),
  x: "tok",
});
/** The sweeps are fire-and-forget: wait for the state they must reach. */
const until = async (check: () => boolean): Promise<void> => {
  for (let attempt = 0; attempt < 100 && !check(); attempt += 1) await wait(20);
};

afterEach(() => {
  for (const dir of dirs.splice(0)) removeTempDir(dir);
  bindProductInsightsEnabled(() => false);
});

describe("scheduleInsightsEventPurge", () => {
  it("purges the past-retention rows at launch and again on the interval", async () => {
    const dir = tempDataDir();
    await appendInsightEvent(dir, oldRow(8, "turn.stopped"));
    await appendInsightEvent(dir, oldRow(1, "feature.used"));

    // the launch sweep, then the daily interval shortened to keep the test fast
    scheduleInsightsEventPurge({ dataDir: dir, initialDelayMs: 0, intervalMs: 30 });
    await until(() => !monthText(dir).includes("turn.stopped"));
    // the 8-day-old row is gone, the fresh one stays
    expect(monthText(dir)).toContain("feature.used");

    // another row past the retention: the interval sweep takes it too
    await appendInsightEvent(dir, oldRow(9, "answer.copied"));
    await until(() => !monthText(dir).includes("answer.copied"));
    expect(monthText(dir).split("\n").filter(Boolean)).toHaveLength(1);
    expect(monthText(dir)).toContain("feature.used");
  });

  it("writes nothing and creates no file for a directory without events", async () => {
    const dir = tempDataDir();
    scheduleInsightsEventPurge({ dataDir: dir, initialDelayMs: 0, intervalMs: 60_000 });
    await wait(50);
    expect(existsSync(join(dir, "insights"))).toBe(false);
  });
});