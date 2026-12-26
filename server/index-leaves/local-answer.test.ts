import { afterEach, expect, it, vi } from "vitest";
import { providerReplyCutMessage } from "../../shared/provider-reply-cut.ts";
import { botRecoveryBackups } from "../bots/bot-runtime-settings.ts";
import { createUnfinishedTurnGuard, decideUnfinishedTurn, unfinishedTurnPrompt } from "../turns/unfinished-turn.ts";
import { createScheduleUnfinishedTurn } from "./scheduleUnfinishedTurn.ts";

const primary = { instanceId: "writer", model: "small" };
const backup = { instanceId: "writer", model: "large" };
const failed = (name: string, output = "Invalid arguments") => ({ tool: { name, ok: false, output } });
const lookup = failed("lookup");
const answer = { kind: "text", text: "All done." };
const empty = { ok: false, failureCause: "provider returned an empty response" };

function fixture(calls: object[], options: { auto?: boolean; enabled?: boolean; fallback?: typeof backup[] } = {}) {
  vi.useFakeTimers();
  const bot = { modelSelection: { ...primary, auto: options.auto ?? true },
    automaticRecovery: { enabled: options.enabled ?? true, backup }, fallback: options.fallback };
  const person = { role: "user", kind: "text", id: "ask", text: "Find the total." };
  const path = [person, ...calls.map(row => ({ role: "bot", kind: "activity", turnId: "one", ...row }))];
  const startTurn = vi.fn(async () => {});
  const host = {
    store: { bot: () => bot, activePath: () => path, taskByThread: () => ({}), projectBotForTask: () => bot },
    unfinishedTurns: createUnfinishedTurnGuard(), decideUnfinishedTurn, unfinishedTurnPrompt,
    cfg: {}, botRecoveryBackups, autoTurnsByThread: new Map([["thread", { entry: primary }]]),
    registry: { get: (id: string) => ({ enabled: id !== "offline", adapter: { capabilities: {} } }) },
    orgEngineTurnRefusal: () => false, orgEngineHidden: () => false, policyModelRefusal: () => undefined,
    checkedTaskModelSwitch: (_bot: unknown, selection: typeof backup) => ({ ok: true, selection }),
    recoveryCapabilityError: () => undefined, turnSpeakers: new Map(), voiceCalls: { active: () => false },
    soloGoals: new Map(), continuationHolds: new Set(), stoppingThreads: new Set(),
    threadBusy: () => false, hasQueuedSteeredMessages: () => false, botAtThreadCapacity: () => false,
    activeGroupTurnForBot: () => false, appendStep: vi.fn(), assertWithinBudget: vi.fn(),
    botmailConfined: { goesOn: vi.fn() }, broadcast: vi.fn(), wireBot: vi.fn(), startTurn,
    UNFINISHED_TURN_DELAY_MS: 10,
  };
  const schedule = createScheduleUnfinishedTurn(() => host);
  const check = (outcome = {}) => schedule("bot", "thread", "one", {
    ok: true, stopped: false, personTurn: true, localModel: true, qualityOnly: true, ...outcome,
  });
  return { check, startTurn, bot, person };
}
afterEach(() => vi.useRealTimers());

it.each([
  ["two rejected calls", [lookup, lookup, answer], {}],
  ["failed command", [failed("run_command"), answer], {}],
  ["test at the end", [failed("pnpm test")], { ok: false, stopReason: "tool_error" }],
  ["empty", [], empty],
  ["silent", [], { emptyAnswer: true }],
  ["cut", [answer], { ok: false, failureCause: providerReplyCutMessage("length") }],
] as const)("continues a local Auto answer once after %s", async (_, calls, outcome) => {
  const { check, startTurn } = fixture([...calls], { fallback: [primary, { ...primary, instanceId: "offline" }, backup] });
  expect(check(outcome)).toBe(true);
  await vi.advanceTimersByTimeAsync(20);
  expect(startTurn).toHaveBeenCalledWith("bot", expect.stringContaining("verify"), expect.objectContaining({ qualityBackup: backup, cardContinuation: true }));
  check(outcome);
  await vi.advanceTimersByTimeAsync(20);
  expect(startTurn).toHaveBeenCalledTimes(1);
});
it("respects the existing selection, answers, permissions and stop", () => {
  for (const settings of [{ auto: false }, { enabled: false }, { fallback: [primary] }]) {
    expect(fixture([], settings).check(empty)).toBeFalsy();
  }
  for (const outcome of [{ localModel: false }, { stopped: true }, { personTurn: false }]) {
    expect(fixture([]).check({ ...empty, ...outcome })).toBeFalsy();
  }
  for (const rows of [[lookup], [lookup, failed("other")], [lookup, lookup, { tool: { name: "lookup", ok: true } }],
    [failed("bash", "Denied by the user.")], [failed("bash"), { kind: "options" }], [answer]]) {
    expect(fixture(rows).check()).toBeFalsy();
  }
});
it("rechecks the person's latest choice before dispatch", async () => {
  const { check, startTurn, bot } = fixture([]);
  check(empty);
  bot.modelSelection.auto = false;
  await vi.advanceTimersByTimeAsync(20);
  expect(startTurn).not.toHaveBeenCalled();
});
