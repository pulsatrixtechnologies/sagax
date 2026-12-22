// A spend notice is the workspace's news, never a bot's (#5147). Crossing the
// organization's spend limit (or a personal one) still reaches the admins,
// who act on the limit, but it names no bot and opens no conversation: the
// bot whose turn crossed the line may be a member's, and its name and mascot
// never reach an admin's app or phone. As announcePlanThresholds does.
import { describe, expect, it } from "vitest";

import { buildSpendNotification } from "../notify.ts";
import { createBookTurnUsage } from "./bookTurnUsage.ts";

/** A member's bot whose turn crosses the line. */
const MEMBER_TURN = {
  botId: "bot-field", botName: "Field helper", threadId: "t-field",
  instanceId: "claude", driverKind: "claudeAgent", model: "claude-fake",
  input: 10, output: 5, costUsd: 0.02, trigger: { kind: "bot", botId: "bot-field" },
};

function world(alerts: { organization?: boolean; personal?: boolean }) {
  const sent: Array<{ payload: Record<string, any>; options: Record<string, unknown> }> = [];
  const state = { month: "2026-11", monthlyUsd: 0.015, spentUsd: 0.02, percent: 133, warnAtPercent: 80 };
  const host: Record<string, any> = {
    DATA_DIR: "/nowhere",
    cfg: {},
    ledgerCost: () => ({ costUsd: 0.02 }),
    operatorPrices: () => ({}),
    orgUsageFacts: () => ({}),
    appendUsage: () => Promise.resolve(),
    noteSpend: () => undefined,
    spendState: () => (alerts.organization ? state : null),
    takeSpendAlert: () => (alerts.organization ? "cap" : null),
    spendAlertText: () => ({ title: "Monthly spend limit reached", body: "$0.02 of $0.015 spent this month (2026-11)." }),
    personalCapNotice: () => (alerts.personal ? { title: "Personal spend limit reached", body: "$0.02 of $0.015 spent this month (2026-11)." } : null),
    buildSpendNotification,
    broadcast: (payload: Record<string, any>, options: Record<string, unknown> = {}) => { sent.push({ payload, options }); },
  };
  return { sent, book: createBookTurnUsage(() => host) };
}

/** A world whose bot holds one project, so a booked row can carry its code. */
function ledgerWorld() {
  const rows: Array<Record<string, any>> = [];
  const projects: Record<string, { id: string; name: string }> = { p1: { id: "p1", name: "Aurora" } };
  const host: Record<string, any> = {
    DATA_DIR: "/nowhere",
    cfg: {},
    ledgerCost: () => ({ costUsd: 0.02 }),
    operatorPrices: () => ({}),
    orgUsageFacts: () => ({}),
    appendUsage: (_dataDir: string, row: Record<string, any>) => { rows.push(row); return Promise.resolve(); },
    noteSpend: () => undefined,
    spendState: () => null,
    takeSpendAlert: () => null,
    personalCapNotice: () => null,
    buildSpendNotification,
    broadcast: () => undefined,
    store: {
      taskByThread: (botId: string, threadId: string) => (botId === "bot-field" && threadId === "t-field" ? { projectId: "p1" } : undefined),
      project: (botId: string, projectId: string) => (botId === "bot-field" ? projects[projectId] : undefined),
      groupByThread: () => undefined,
    },
  };
  return { rows, projects, book: createBookTurnUsage(() => host) };
}

// GAP-7a (#9260): the lot's ledger half. The code lands on the row where the
// row is built, from the project the thread ran under at turn time; a thread
// that moves to another project keeps its earlier rows under their own code.
describe("bookTurnUsage project code", () => {
  it("records the project of the thread on the booked row", () => {
    const { rows, book } = ledgerWorld();
    book(MEMBER_TURN, true);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.projectCode).toBe("Aurora");
  });

  it("leaves a row under no project unassigned", () => {
    const { rows, book } = ledgerWorld();
    book({ ...MEMBER_TURN, threadId: "t-elsewhere" }, true);
    expect(rows[0]).not.toHaveProperty("projectCode");
  });

  it("keeps the earlier rows under their code when the thread moves to another project", () => {
    const { rows, projects, book } = ledgerWorld();
    book(MEMBER_TURN, true);
    projects.p1 = { id: "p1", name: "Birch" };
    book(MEMBER_TURN, true);
    expect(rows.map((row) => row.projectCode)).toEqual(["Aurora", "Birch"]);
  });
});

describe("bookTurnUsage spend notices", () => {
  it("tells the admins the organization's limit was reached, without naming the bot that crossed it", () => {
    const { sent, book } = world({ organization: true });
    book(MEMBER_TURN, true);
    expect(sent).toEqual([{
      payload: { kind: "notify", notification: { kind: "spend", botId: "", botName: "", threadId: "", title: "Monthly spend limit reached", body: "$0.02 of $0.015 spent this month (2026-11)." } },
      options: { adminOnly: true },
    }]);
    // neither the bot, its name nor its conversation travels with it
    expect(JSON.stringify(sent)).not.toMatch(/bot-field|Field helper|t-field/);
  });

  it("names no bot in a personal limit's notice either", () => {
    const { sent, book } = world({ personal: true });
    book(MEMBER_TURN, true);
    expect(sent.map((entry) => entry.payload.notification)).toEqual([
      { kind: "spend", botId: "", botName: "", threadId: "", title: "Personal spend limit reached", body: "$0.02 of $0.015 spent this month (2026-11)." },
    ]);
    expect(JSON.stringify(sent)).not.toMatch(/bot-field|Field helper|t-field/);
  });

  it("stays quiet while no limit is crossed", () => {
    const { sent, book } = world({});
    book(MEMBER_TURN, true);
    expect(sent).toEqual([]);
  });
});
