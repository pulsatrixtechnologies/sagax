// An unanswered card that reaches its deadline writes one approval.expired
// row with the card's kind. A card already answered writes none.
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { appends } = vi.hoisted(() => ({ appends: [] as Promise<boolean>[] }));
vi.mock("../insights/events-store.ts", async (importActual) => {
  const actual = await importActual<typeof import("../insights/events-store.ts")>();
  return {
    ...actual,
    appendInsightEvent: (dir: string, row: unknown) => {
      const append = actual.appendInsightEvent(dir, row);
      appends.push(append);
      return append;
    },
  };
});

import { bindProductInsightsEnabled } from "../insights/events-store.ts";
import { bindInteractionEventsDataDir } from "../insights/interaction-events.ts";
import { clearInsightsTokens } from "../insights/session-tokens.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { createScheduleApprovalExpiry } from "./scheduleApprovalExpiry.ts";

const TARGET = {
  threadId: "t1",
  requestId: "req-1",
  messageId: "m1",
  instanceId: "inst-1",
  botId: "b1",
  botName: "Helper",
};

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "insights-expiry-"));
  bindInteractionEventsDataDir(dir);
  bindProductInsightsEnabled(() => true);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  appends.length = 0;
  clearInsightsTokens();
  bindProductInsightsEnabled(() => false);
  removeTempDir(dir);
});

async function expire(card: Record<string, unknown>): Promise<void> {
  const host = {
    DATA_DIR: dir,
    appendDecision: () => {},
    store: {
      messagesFor: () => [{ id: TARGET.messageId, card }],
      patchMessage: () => { card.expired = true; },
    },
    runningTurnEngines: new Map(),
    registry: { get: () => ({ adapter: { respondToRequest: async () => {} } }) },
    askMessageByRequest: new Map(),
    pendingCommandRules: new Map(),
    withdrawApprovalNotice: () => {},
  };
  createScheduleApprovalExpiry(() => host)(TARGET, 5);
  await vi.advanceTimersByTimeAsync(5);
  for (let turn = 0; turn < 20 && appends.length === 0; turn += 1) await Promise.resolve();
  await Promise.all(appends);
}

const rows = (): Array<Record<string, unknown>> => {
  const events = join(dir, "insights");
  if (!existsSync(events)) return [];
  return readdirSync(events).flatMap((name) => readFileSync(join(events, name), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>));
};

describe("approval expiry and the product event", () => {
  it("writes one row with the card's kind when the card expires unanswered", async () => {
    await expire({ requestId: TARGET.requestId, tool: "Read" });
    const written = rows();
    expect(written).toHaveLength(1);
    expect(written[0]!.n).toBe("approval.expired");
    expect(written[0]!.b).toBe(TARGET.botId);
    expect(written[0]!.d).toEqual({ kind: "approval" });
  });

  it("writes nothing when the card was already answered", async () => {
    await expire({ requestId: TARGET.requestId, tool: "Read", answered: "allow" });
    expect(rows()).toEqual([]);
  });
});
