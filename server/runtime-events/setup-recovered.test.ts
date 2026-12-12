// A bot whose every conversation was marked "needs setup" on one engine, after its default moved to an engine that
// answers (upstream #8423). The store's fold alone keeps the label once the conversation that answered is closed.
import { rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DATA_DIR } from "../config.ts";
import type { ModelSelection } from "../contracts.ts";
import { peerStatus, peerStatusWords } from "../peers/peer-roster.ts";
import { Store } from "../store.ts";
import { createSetupRecovery, setupRecoveryOf } from "./setup-recovered.ts";
import { handleTurnCompleted } from "./turn-completed.ts";

const FIRST: ModelSelection = { instanceId: "nimbus", model: "nimbus-large" };
const SECOND: ModelSelection = { instanceId: "cirrus", model: "cirrus-small" };
const OWN: ModelSelection = { instanceId: "stratus", model: "stratus-mini" };
const NEEDS_SETUP = "unavailable, needs setup";
const roster = (store: Store, botId: string) => peerStatusWords(peerStatus(store.bot(botId)?.activity, store.bot(botId)?.busy));
const isEngine = (instanceId: string) => [FIRST, SECOND, OWN].some((engine) => engine.instanceId === instanceId);
const ENGINE_TURN = { replayed: false, stopped: false, isEngine };

/** A bot whose only open conversation failed setup, and a later conversation; `at` sets when marks are made. */
function setup(options: { failedOwner?: string } = {}) {
  const store = new Store(() => FIRST);
  const bot = store.createBot({ name: "Ada" }, { seedMessages: false });
  const failed = bot.tasks![0]!;
  if (options.failedOwner) store.assignTaskOwners([{ botId: bot.id, threadId: failed.threadId, ownerPrincipalId: options.failedOwner }]);
  const later = store.createTask(bot.id, "later", false)!;
  let clock = 0;
  const recovery = createSetupRecovery(store, () => clock);
  const markFailed = () => {
    store.setTaskActivity(bot.id, failed.threadId, "dead");
    recovery.failed(bot.id, failed.threadId);
  };
  const startLater = () => {
    store.setTaskActivity(bot.id, later.threadId, "working");
    return store.taskByThread(bot.id, later.threadId)!.turnStartedAt!;
  };
  /** The later conversation settles and is closed: the fold no longer counts it as proof the bot is reachable. */
  const closeLater = () => {
    store.setTaskActivity(bot.id, later.threadId, "idle");
    store.setTaskClosedBy(bot.id, later.threadId, { botId: bot.id, name: bot.name, at: 9 });
  };
  const activity = () => store.taskByThread(bot.id, failed.threadId)?.activity;
  return { store, bot, failed, later, recovery, markFailed, startLater, closeLater, activity, at: (time: number) => { clock = time; } };
}

describe("a bot whose conversations failed setup", () => {
  beforeEach(() => { rmSync(DATA_DIR, { recursive: true, force: true }); });
  afterEach(() => { vi.useRealTimers(); });

  it("clears a conversation that follows the bot's default once that default moved to the engine that just answered", () => {
    const { store, bot, failed, later, recovery, markFailed, startLater, closeLater, activity, at } = setup();
    at(1);
    store.markTaskDispatched(bot.id, failed.threadId, FIRST.instanceId);
    markFailed();
    store.patchBot(bot.id, { modelSelection: SECOND });
    startLater();
    store.markTaskDispatched(bot.id, later.threadId, SECOND.instanceId);
    recovery.succeeded(bot.id, later.threadId, ENGINE_TURN);
    closeLater();
    // Without the recovery the closed conversation is no proof to the fold, and the label came back.
    expect(activity()).toBe("idle");
    expect(roster(store, bot.id)).not.toBe(NEEDS_SETUP);
  });

  it("clears a conversation last sent to the engine that just answered", () => {
    const { store, bot, failed, later, recovery, markFailed, startLater, activity, at } = setup();
    at(1);
    store.markTaskDispatched(bot.id, failed.threadId, FIRST.instanceId);
    markFailed();
    startLater();
    store.markTaskDispatched(bot.id, later.threadId, FIRST.instanceId);
    recovery.succeeded(bot.id, later.threadId, ENGINE_TURN);
    expect(activity()).toBe("idle");
  });

  it("keeps a conversation set to its own engine marked when the bot's default moved to the engine that answered", () => {
    const { store, bot, failed, later, recovery, markFailed, startLater, activity, at } = setup();
    at(1);
    store.markTaskDispatched(bot.id, failed.threadId, OWN.instanceId);
    markFailed();
    store.patchBot(bot.id, { modelSelection: SECOND });
    // A default change drops every conversation's own model (Store.patchBot), so this one is chosen after it.
    store.patchTask(bot.id, failed.threadId, { modelSelection: OWN });
    startLater();
    store.markTaskDispatched(bot.id, later.threadId, SECOND.instanceId);
    recovery.succeeded(bot.id, later.threadId, ENGINE_TURN);
    expect(activity()).toBe("dead");
  });

  it("reads a conversation carried in from elsewhere (no engine yet) as on the engine it is set to", () => {
    const { store, bot, failed, later, recovery, markFailed, startLater, activity, at } = setup();
    at(1);
    store.markTaskDispatched(bot.id, failed.threadId, "carried-in:1");
    markFailed();
    startLater();
    store.markTaskDispatched(bot.id, later.threadId, FIRST.instanceId);
    recovery.succeeded(bot.id, later.threadId, ENGINE_TURN);
    expect(activity()).toBe("idle");
  });

  it("keeps a mark made after the answering turn started: that turn began before the sign-in lapsed", () => {
    const { bot, later, recovery, markFailed, startLater, activity, at } = setup();
    const startedAt = startLater();
    at(startedAt + 60_000);
    markFailed();
    recovery.succeeded(bot.id, later.threadId, ENGINE_TURN);
    expect(activity()).toBe("dead");
  });

  it("keeps the mark for a turn saved steps answered with no engine call, for a turn the person stopped, and for a turn that never started", () => {
    const { bot, later, recovery, markFailed, startLater, activity, at } = setup();
    at(1);
    markFailed();
    recovery.succeeded(bot.id, later.threadId, ENGINE_TURN);
    expect(activity()).toBe("dead");
    startLater();
    recovery.succeeded(bot.id, later.threadId, { ...ENGINE_TURN, replayed: true });
    expect(activity()).toBe("dead");
    recovery.succeeded(bot.id, later.threadId, { ...ENGINE_TURN, stopped: true });
    expect(activity()).toBe("dead");
  });

  it("keeps another person's conversation marked: the turn that answered ran on someone else's sign-in", () => {
    const { bot, later, recovery, markFailed, startLater, activity, at } = setup({ failedOwner: "ada@acme.test" });
    at(1);
    markFailed();
    startLater();
    recovery.succeeded(bot.id, later.threadId, ENGINE_TURN);
    expect(activity()).toBe("dead");
  });

  /** A real store behind a host whose every other member is a callable no-op, and one conversation marked by a setup error. */
  function runtime(savedSteps?: { dispatch: { answering: () => boolean } }) {
    const store = new Store(() => FIRST);
    const bot = store.createBot({ name: "Ada" }, { seedMessages: false });
    const failed = bot.tasks![0]!;
    const later = store.createTask(bot.id, "later", false)!;
    const noop: any = new Proxy(function () {}, {
      get: (_t, prop) => (prop === "then" || prop === Symbol.iterator ? undefined : noop),
      apply: () => undefined,
    });
    const host: any = new Proxy({ store, scheduleTurnDigest: () => Promise.resolve(), ...(savedSteps ? { savedSteps } : {}),
      registry: { get: (id: string) => (isEngine(id) ? { instanceId: id } : undefined) } }, {
      get: (own: any, prop) => (prop in own ? own[prop] : noop),
    });
    store.markTaskDispatched(bot.id, failed.threadId, FIRST.instanceId);
    // What the runtime's setup error does (runtime-lifecycle.ts).
    store.setTaskActivity(bot.id, failed.threadId, "dead");
    setupRecoveryOf(store).failed(bot.id, failed.threadId);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 60_000);
    store.setTaskActivity(bot.id, later.threadId, "working");
    store.markTaskDispatched(bot.id, later.threadId, FIRST.instanceId);
    const complete = () => {
      try {
        handleTurnCompleted({ type: "turn.completed", threadId: later.threadId, turnId: "turn-1", ok: true },
          { bot: store.bot(bot.id), pushMessage: () => {}, completedTurnId: "turn-1" }, host);
      } catch {
        // later steps of the handler are not under test
      }
    };
    const activityOf = (threadId: string) => store.taskByThread(bot.id, threadId)?.activity;
    return { failed, later, complete, activityOf };
  }

  it("is fed by the turn's completion: the next turn the engine answered clears the mark the setup error made", async () => {
    const { failed, later, complete, activityOf } = runtime();
    complete();
    // The turn's task settles once its digest has.
    await vi.waitFor(() => expect(activityOf(later.threadId)).toBe("idle"));
    expect(activityOf(failed.threadId)).toBe("idle");
  });

  it("keeps the mark after a turn saved steps answered, read while the event is handled: they forget the turn right after", async () => {
    let handling = true;
    const { failed, later, complete, activityOf } = runtime({ dispatch: { answering: () => handling } });
    complete();
    handling = false;
    await vi.waitFor(() => expect(activityOf(later.threadId)).toBe("idle"));
    expect(activityOf(failed.threadId)).toBe("dead");
  });
});
