import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeTempDir } from "../testing/cleanup.ts";
import { bindProductInsightsEnabled } from "./events-store.ts";
import { clearInsightsTokens, launchInsightsToken, sessionTokenFor } from "./session-tokens.ts";
import { bindInteractionEventsDataDir, noteApprovalExpired, noteMessageReworked, noteTurnStopped } from "./interaction-events.ts";
import { clearTurnCounters, noteTurnQueued } from "../turns/turn-trace.ts";

const dirs: string[] = [];
function tempDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "insights-notes-"));
  dirs.push(dir);
  bindInteractionEventsDataDir(dir);
  return dir;
}

/** The writes are fire-and-forget: let them land. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

const rowsOf = (dir: string): Array<Record<string, unknown>> => {
  const monthDir = join(dir, "events");
  if (!existsSync(monthDir)) return [];
  const month = readdirSync(monthDir).find((name) => /^\d{4}-\d{2}\.jsonl$/.test(name));
  if (!month) return [];
  return readFileSync(join(monthDir, month), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
};

afterEach(() => {
  clearTurnCounters();
  clearInsightsTokens();
  for (const dir of dirs.splice(0)) removeTempDir(dir);
  bindProductInsightsEnabled(() => false);
});

describe("the server-side interaction events", () => {
  it("writes nothing while the flag is off", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => false);
    noteTurnStopped({ botId: "b1", threadId: "t1", auth: { kind: "session", session: { id: "s1" } } });
    noteMessageReworked({ botId: "b1", regenerated: true });
    noteApprovalExpired({ botId: "b1", kind: "approval" });
    await settle();
    expect(existsSync(join(dir, "events"))).toBe(false);
  });

  it("notes a stop with the bot and the time the turn had run, with the session token", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    const at = Date.now() - 42_000;
    noteTurnQueued("t-stop", at);
    noteTurnStopped({ botId: "b1", threadId: "t-stop", auth: { kind: "session", session: { id: "s1" } } });
    await settle();
    const rows = rowsOf(dir);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.n).toBe("turn.stopped");
    expect(rows[0]!.b).toBe("b1");
    expect(rows[0]!.x).toBe(sessionTokenFor("s1"));
    const afterMs = (rows[0]!.d as { afterMs: number }).afterMs;
    expect(afterMs).toBeGreaterThanOrEqual(42_000);
    expect(afterMs).toBeLessThan(42_000 + 10_000);
    // no thread anywhere on the row
    expect(JSON.stringify(rows[0])).not.toContain("t-stop");
  });

  it("counts a regenerate and an edit apart, carrying neither text", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    noteMessageReworked({ botId: "b1", auth: { kind: "session", session: { id: "s1" } }, regenerated: true });
    noteMessageReworked({ botId: "b1", auth: { kind: "session", session: { id: "s1" } }, regenerated: false });
    await settle();
    const rows = rowsOf(dir);
    // the two appends run in parallel: their order on disk is not fixed
    expect(rows.map((row) => row.n).sort()).toEqual(["message.edited", "turn.regenerated"]);
    expect(rows.every((row) => row.d === undefined)).toBe(true);
  });

  it("notes an expired approval with its kind and the per-launch token", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    noteApprovalExpired({ botId: "b1", kind: "review" });
    await settle();
    const rows = rowsOf(dir);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.n).toBe("approval.expired");
    expect(rows[0]!.d).toEqual({ kind: "review" });
    expect(rows[0]!.x).toBe(launchInsightsToken());
  });
});