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
    ok: true, stopped: false, personTurn: true, localModel: true, checkLocal: true, ...outcome,
  });
  return { check, startTurn, bot, person, holds: host.continuationHolds };
}
afterEach(() => vi.useRealTimers());

it.each([
  ["two rejected calls", [lookup, lookup, answer], {}],
  ["failed command", [failed("run_command"), answer], {}],
  ["test at the end", [failed("pnpm test")], { ok: false, stopReason: "tool_error" }],
  ["empty", [], empty],
  ["provider rejection", [], { ok: false, answerFailure: "rejected" }],
  ["stream cut", [answer], { ok: false, failureCause: "Stream ended before completion" }],
  ["length signal", [answer], { answerFailure: "cut" }],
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

it("reserves one local re-ask before the request settles, even with Auto off", async () => {
  const { check, startTurn } = fixture([{ kind: "text", text: "Opening the report now." }], { auto: false });
  expect(check()).toBe(true);
  await vi.advanceTimersByTimeAsync(20);
  expect(startTurn).toHaveBeenCalledWith("bot", expect.stringContaining("announced"), { threadId: "thread", cardContinuation: true });
  expect(check()).toBeFalsy();
});

it("does not re-ask after an in-driver nudge, a stale request or a permission refusal", () => {
  const line = { kind: "text", text: "Opening the report now." };
  expect(fixture([line]).check({ actionNudged: true })).toBeFalsy();
  expect(fixture([line]).check({ messageId: "previous" })).toBeFalsy();
  expect(fixture([failed("bash", "Denied by the user."), line]).check()).toBeFalsy();
});

it("leaves a failed command with the person when the reply asks a question", () => {
  const question = { kind: "text", text: "Two tests fail. Should I update the snapshots or fix the code?" };
  expect(fixture([failed("pnpm test"), question]).check()).toBeFalsy();
});

it.each(["unavailable", "rejected"])("reports a held failure when the backup is %s", async reason => {
  const { check, startTurn, bot } = fixture([]);
  const onNotStarted = vi.fn();
  expect(check({ ...empty, onNotStarted })).toBe(true);
  if (reason === "unavailable") bot.modelSelection.auto = false;
  else startTurn.mockRejectedValueOnce(new Error("Unavailable"));
  await vi.advanceTimersByTimeAsync(20);
  expect(onNotStarted).toHaveBeenCalledTimes(1);
});

it.each([true, false])("holds the retry until settlement and releases it (current: %s)", async current => {
  const { check, startTurn, holds } = fixture([]);
  let settle!: (current: boolean) => void;
  expect(check({ ...empty, afterSettlement: (resume: typeof settle) => { settle = resume; } })).toBe(true);
  await vi.advanceTimersByTimeAsync(1500);
  expect(startTurn).not.toHaveBeenCalled();
  expect(holds.has("thread")).toBe(true);
  settle(current);
  await vi.advanceTimersByTimeAsync(20);
  expect(startTurn).toHaveBeenCalledTimes(current ? 1 : 0);
  expect(holds.has("thread")).toBe(false);
});
