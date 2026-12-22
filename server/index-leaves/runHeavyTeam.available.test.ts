// M-20261129-006 (the case #5696 left open): an expert whose seat falls in
// the middle of a Heavy run is replaced by a model this person can still be
// served by, and the round goes on there. The pick's seat list is minutes old
// by then, so the bench reads the offer again: an engine the organization hid
// since, one with no usable account, one off or not answering, one at its
// usage limit, or a model the engine stopped listing is never the replacement.
// The refusal only shows when no seat is left, once, on the row the person
// already reads.
import { describe, expect, it, vi } from "vitest";

import { createHeavySeatsOpen, createRunHeavyTeam } from "./runHeavyTeam.ts";

class DirectTurnSetupCancelled extends Error {}

const FORBIDDEN = "Upstream HTTP 403: This model is not available on your plan. No tool calls were seen before it stopped.";
const LIMITED = "Upstream HTTP 429: Rate limit reached, try again later.";

/** What each account answers: `falls` seats fail with `failure`. */
function world(input: {
  /** The engines this person can be served by now (autoEnginesFor's answer). */
  offered: Array<{ instanceId: string; models: string[] }>;
  hidden?: string[];
  limited?: string[];
  /** model id -> the outcome its thread gets. */
  answers: Record<string, { status: string; text: string }>;
  team: Array<{ instanceId: string; model: string; engineLabel: string; modelLabel: string }>;
}) {
  const hidden = new Set(input.hidden ?? []);
  const limited = new Set(input.limited ?? []);
  const threads = new Map<string, { instanceId: string; model: string }>();
  const asked: string[] = [];
  const rows: any[] = [];
  let nextThread = 0;

  const engines = input.offered.map((engine) => ({
    instanceId: engine.instanceId,
    driverKind: "openaiCompat",
    displayName: engine.instanceId,
    models: { default: engine.models[0]!, options: engine.models.map((id) => ({ id, label: id.toUpperCase() })) },
  }));

  const host = {
    botmailConfined: { setOff: () => ({}), goesOn: () => {} },
    DirectTurnSetupCancelled,
    registry: { get: () => ({ adapter: { capabilities: {} } }) },
    store: {
      bot: () => ({ id: "bot-1", name: "Nova" }),
      isConfidentialThread: () => false,
      isHeavyExpert: () => false,
      createTask: (_botId: string, title: string, _pinned: boolean, _meta: unknown, _info: unknown, _mode: string, _owner: string, selection: any) => {
        if (title.startsWith("Heavy plan")) return { threadId: "plan" };
        const threadId = `expert-${++nextThread}`;
        threads.set(threadId, { instanceId: selection.instanceId, model: selection.model });
        return { threadId };
      },
      confineHeavyExpert: () => true,
      appendMessage: (_threadId: string, message: any) => ({ id: "row-1", ...message }),
      patchMessage: (_threadId: string, _id: string, patch: any) => rows.push(patch.tool?.team),
      messagesFor: () => [],
      taskByThread: () => undefined,
    },
    isRelayPart: () => false,
    openedThreadOwner: () => "ada",
    openerFrom: () => "ada",
    noteRelayParent: vi.fn(),
    threadStarters: new Map(),
    directTurnClaimIsCurrent: () => true,
    interruptDirectThread: vi.fn(async () => undefined),
    bus: { subscribe: () => () => {} },
    autoPayerKey: () => "ada",
    rememberAutoRefusal: vi.fn(),
    // the offer the turn would read NOW: what createHeavySeatsOpen asks about
    autoEnginesFor: () => engines,
    orgEngineHidden: (instanceId: string) => hidden.has(instanceId),
    limitFailover: { autoExcluded: (_payer: string, _engines: unknown) => limited, limitedUntil: () => null },
    askBotAndWait: vi.fn(async (_botId: string, prompt: string, _a: number, _b: string, _parent: string, threadId: string) => {
      if (threadId === "plan") {
        if (prompt.includes("Reply with JSON only")) {
          return { status: "reply", text: JSON.stringify({ experts: [{ persona: "Skeptic", focus: "risks" }, { persona: "Pragmatist", focus: "steps" }] }) };
        }
        return { status: "reply", text: "the plan holds\nVERDICT: AGREE" };
      }
      const seat = threads.get(threadId)!;
      asked.push(seat.model);
      const answer = input.answers[seat.model] ?? { status: "reply", text: "a plan of my own\nVERDICT: AGREE" };
      return answer;
    }),
    releaseBootEngineSlot: vi.fn(),
    idleEngines: { forget: vi.fn() },
    releaseThreadEngines: vi.fn(),
    perspicaxMcp: { noteEngineCold: vi.fn() },
  };

  const state: Record<string, any> = {
    threadId: "t-main", botId: "bot-1", dispatchClaimId: "claim-1", text: "Plan the migration",
    userMessage: { id: "m1", text: "Plan the migration" }, speaker: "ada",
    autoTurn: {
      pick: {
        mode: "heavy", engineLabel: "Claude", modelLabel: "Opus",
        selection: { instanceId: input.team[0]!.instanceId, model: input.team[0]!.model },
        team: input.team,
      },
    },
  };

  return { host, state, asked, row: () => rows.at(-1) };
}

/** Three seats from the pick, one of them no longer offered to this person. */
const TEAM = [
  { instanceId: "claude", model: "opus", engineLabel: "Claude", modelLabel: "Opus" },
  { instanceId: "router", model: "gpt", engineLabel: "Router", modelLabel: "GPT" },
  { instanceId: "grokbox", model: "grok", engineLabel: "GrokBox", modelLabel: "Grok" },
];

describe("M-20261129-006: a fallen expert takes a seat that can still serve this person", () => {
  it("the expert is replaced and the round goes on: the seat that stopped answering is never sat on", async () => {
    // the pick offered grokbox; by the time the router refused, it was gone
    // (its account, its engine or the organization's list moved). The bench
    // must not send the expert there: it goes on on the team's other model.
    const w = world({
      offered: [{ instanceId: "claude", models: ["opus"] }, { instanceId: "router", models: ["gpt"] }],
      answers: { gpt: { status: "failed", text: LIMITED }, grok: { status: "failed", text: "Upstream HTTP 503: upstream connect error" } },
      team: TEAM,
    });
    const state = w.state;
    await createRunHeavyTeam(() => w.host)(state);

    // never asked on a seat this person cannot be served by
    expect(w.asked).not.toContain("grok");
    // one refusal told, and who took the expert: the row reads the real cause
    const row = w.row();
    expect(row.refusals).toHaveLength(1);
    expect(row.refusals[0]).toMatchObject({ n: 2, engineLabel: "Router", modelLabel: "GPT", cause: "limit", status: 429, replacedBy: { engineLabel: "Claude", modelLabel: "Opus" } });
    // both experts answered on their seats: the team is whole, nobody was lost
    expect(row.agents.map((agent: any) => [agent.n, agent.status, agent.modelLabel])).toEqual([[1, "done", "Opus"], [2, "done", "Opus"]]);
    // the turn answers: the leader got the team's notes and acts
    expect(state.heavyNotes).toContain("Team of Experts (Heavy mode)");
    expect(state.heavyNotes).toContain("Expert 2, Pragmatist (Opus)");
  });

  it("an offered engine the organization hid is never the replacement (autoEnginesFor keeps the bot's own engine)", async () => {
    const w = world({
      offered: [{ instanceId: "claude", models: ["opus"] }, { instanceId: "router", models: ["gpt"] }, { instanceId: "grokbox", models: ["grok"] }],
      hidden: ["grokbox"],
      answers: { gpt: { status: "failed", text: LIMITED } },
      team: TEAM,
    });
    await createRunHeavyTeam(() => w.host)(w.state);
    expect(w.asked).not.toContain("grok");
    expect(w.row().refusals[0]).toMatchObject({ replacedBy: { engineLabel: "Claude", modelLabel: "Opus" } });
  });

  it("with no seat left to sit on, the expert leaves and the error is told once, clearly", async () => {
    // every other seat is out of this person's offer: the refused one is the
    // only model left, and Heavy says so instead of failing the turn
    const w = world({
      offered: [{ instanceId: "router", models: ["gpt"] }],
      answers: { gpt: { status: "failed", text: FORBIDDEN } },
      team: TEAM,
    });
    const state = w.state;
    await createRunHeavyTeam(() => w.host)(state);

    expect(w.asked).not.toContain("grok");
    const row = w.row();
    // one line for the refused seat, no second copy of the same error
    expect(row.refusals).toHaveLength(1);
    expect(row.refusals[0]).toMatchObject({ engineLabel: "Router", modelLabel: "GPT", cause: "access", status: 403 });
    expect(row.refusals[0]!.replacedBy).toBeUndefined();
    // the seat had no successor: the expert is not part of the team
    expect(row.agents.map((agent: any) => agent.n)).toEqual([1]);
    // and the person's turn still gets its answer, from the leader
    expect(state.heavyNotes).toContain("Team of Experts (Heavy mode)");
    expect(state.heavyNotes).toContain("Expert 1, Skeptic (Opus)");
    // what no other try will change leaves the offer for a while
    expect(w.host.rememberAutoRefusal).toHaveBeenCalledWith("ada", { instanceId: "router", model: "gpt" });
  });
});

describe("M-20261129-006: what still counts as an available seat, read when a seat falls", () => {
  const bot = { id: "bot-1" };
  const seatsOpen = createHeavySeatsOpen(() => ({
    autoPayerKey: () => "ada",
    autoEnginesFor: () => [
      { instanceId: "claude", models: { options: [{ id: "opus" }, { id: "haiku" }] } },
      { instanceId: "router", models: { options: [{ id: "gpt" }] } },
      { instanceId: "atlimit", models: { options: [{ id: "strong" }] } },
      // autoEnginesFor keeps the bot's own engine when the organization hid it
      // (D-20261126-018): only orgEngineHidden takes it out of the seats
      { instanceId: "hidden", models: { options: [{ id: "strong" }] } },
    ],
    orgEngineHidden: (instanceId: string) => instanceId === "hidden",
    limitFailover: { autoExcluded: () => new Set(["atlimit"]) },
  }));
  const open = seatsOpen({ bot, speaker: "ada" });

  it("an engine offered to this person, with the model it lists, is a seat", () => {
    expect(open({ instanceId: "claude", model: "opus" })).toBe(true);
    expect(open({ instanceId: "router", model: "gpt" })).toBe(true);
  });

  it("never a provider the organization hid, one at its usage limit, or one no longer offered", () => {
    // autoEnginesFor is the account and the engine's health: an engine off,
    // not answering, or with no account this person can use is not in it
    expect(open({ instanceId: "hidden", model: "strong" })).toBe(false);
    expect(open({ instanceId: "atlimit", model: "strong" })).toBe(false);
    expect(open({ instanceId: "gone", model: "opus" })).toBe(false);
  });

  it("never a seat a refusal still holds for this person", () => {
    const held = createHeavySeatsOpen(() => ({
      autoPayerKey: () => "ada",
      autoRefusalsFor: () => [{ instanceId: "claude", model: "opus" }],
      autoEnginesFor: () => [{ instanceId: "claude", models: { options: [{ id: "opus" }, { id: "haiku" }] } }],
    }))({ bot, speaker: "ada" });
    expect(held({ instanceId: "claude", model: "opus" })).toBe(false);
    expect(held({ instanceId: "claude", model: "haiku" })).toBe(true);
  });

  it("an offer that cannot be read is no seat", () => {
    const broken = createHeavySeatsOpen(() => ({ autoPayerKey: () => "ada", autoEnginesFor: () => { throw new Error("boom"); } }));
    expect(broken({ bot, speaker: "ada" })({ instanceId: "claude", model: "opus" })).toBe(false);
  });

  it("never a model the engine stopped listing", () => {
    expect(open({ instanceId: "claude", model: "retired-model" })).toBe(false);
  });

  it("reads the offer once per seat it offers: an engine that fell mid-run stops being a seat", () => {
    let engines = [{ instanceId: "claude", models: { options: [{ id: "opus" }] } }];
    const live = createHeavySeatsOpen(() => ({
      autoPayerKey: () => "ada",
      autoEnginesFor: () => engines,
      limitFailover: { autoExcluded: () => new Set<string>() },
    }));
    expect(live({ bot, speaker: "ada" })({ instanceId: "claude", model: "opus" })).toBe(true);
    // claude's account went away while the team worked: the next offer reads
    // that, and the run moves the expert to what answers now
    engines = [{ instanceId: "grokbox", models: { options: [{ id: "grok" }] } }];
    const after = live({ bot, speaker: "ada" });
    expect(after({ instanceId: "claude", model: "opus" })).toBe(false);
    expect(after({ instanceId: "grokbox", model: "grok" })).toBe(true);
  });
});
