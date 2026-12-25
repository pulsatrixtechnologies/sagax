import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeTempDir } from "../testing/cleanup.ts";
import { bindProductInsightsEnabled } from "./events-store.ts";
import { clearInsightsTokens, drawnLaunchInsightsToken, drawnSessionInsightsToken, launchInsightsToken, sessionTokenFor } from "./session-tokens.ts";
import { bindInteractionEventsDataDir, noteApprovalExpired, noteMessageReworked, noteTurnStopped } from "./interaction-events.ts";

const dirs: string[] = [];
function tempDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "insights-notes-"));
  dirs.push(dir);
  bindInteractionEventsDataDir(dir);
  return dir;
}

const rowsOf = (dir: string): Array<Record<string, unknown>> => {
  const monthDir = join(dir, "insights");
  if (!existsSync(monthDir)) return [];
  const month = readdirSync(monthDir).find((name) => /^\d{4}-\d{2}\.jsonl$/.test(name));
  if (!month) return [];
  return readFileSync(join(monthDir, month), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
};

afterEach(() => {
  clearInsightsTokens();
  for (const dir of dirs.splice(0)) removeTempDir(dir);
  bindProductInsightsEnabled(() => false);
});

describe("the server-side interaction events", () => {
  it("writes nothing while the flag is off", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => false);
    await noteTurnStopped({ botId: "b1", auth: { kind: "session", session: { id: "s1" } } });
    await noteMessageReworked({ botId: "b1", regenerated: true });
    await noteApprovalExpired({ botId: "b1", kind: "approval" });
    expect(existsSync(join(dir, "insights"))).toBe(false);
  });

  it("draws no token while the flag is off", async () => {
    tempDataDir();
    clearInsightsTokens();
    bindProductInsightsEnabled(() => false);
    await noteTurnStopped({ botId: "b1", auth: { kind: "session", session: { id: "s-off" } } });
    await noteMessageReworked({ botId: "b1", auth: { kind: "session", session: { id: "s-off" } }, regenerated: false });
    await noteApprovalExpired({ botId: "b1", kind: "approval" });
    expect(drawnSessionInsightsToken("s-off")).toBeUndefined();
    expect(drawnLaunchInsightsToken()).toBeNull();
  });

  it("notes a stop with the bot and the session token, and no measure of the turn", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    await noteTurnStopped({ botId: "b1", auth: { kind: "session", session: { id: "s1" } } });
    const rows = rowsOf(dir);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.n).toBe("turn.stopped");
    expect(rows[0]!.b).toBe("b1");
    expect(rows[0]!.x).toBe(sessionTokenFor("s1"));
    // no duration, no thread: the row is its name, time, bot and token
    expect(Object.keys(rows[0]!).sort()).toEqual(["b", "n", "t", "x"]);
  });

  it("counts a regenerate and an edit apart, carrying neither text", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    await noteMessageReworked({ botId: "b1", auth: { kind: "session", session: { id: "s1" } }, regenerated: true });
    await noteMessageReworked({ botId: "b1", auth: { kind: "session", session: { id: "s1" } }, regenerated: false });
    const rows = rowsOf(dir);
    expect(rows.map((row) => row.n)).toEqual(["turn.regenerated", "message.edited"]);
    expect(rows.every((row) => row.d === undefined)).toBe(true);
  });

  it("notes an expired approval with its kind and the per-launch token", async () => {
    const dir = tempDataDir();
    bindProductInsightsEnabled(() => true);
    await noteApprovalExpired({ botId: "b1", kind: "review" });
    const rows = rowsOf(dir);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.n).toBe("approval.expired");
    expect(rows[0]!.d).toEqual({ kind: "review" });
    expect(rows[0]!.x).toBe(launchInsightsToken());
  });
});