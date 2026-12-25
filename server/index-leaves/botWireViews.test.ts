import { workspaceLineName } from "../../shared/workspace-line.ts";
import { rmSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";

import { effectiveBotOwner as resolveBotOwner } from "../bots/bot-owner.ts";
import { DATA_DIR } from "../config.ts";
import { Store, type BotRecord } from "../store.ts";
import { narrowBotForViewer, viewerThread } from "../threads/thread-privacy.ts";
import { createBotWireViews, HELD_ACTIVITY } from "./botWireViews.ts";
import { createViewerBotActivity } from "./viewerBotActivity.ts";

const ALICE = "pr_00000000-0000-4000-8000-000000000001";
const BOB = "pr_00000000-0000-4000-8000-000000000002";
const model = { instanceId: "claude", model: "fixture" };

function fixture(external = false) {
  const store = new Store(() => model);
  const bot = store.createBot({ name: "Shared fixture", ownerUserId: ALICE }, { seedMessages: false });
  store.patchTask(bot.id, bot.threadId, { title: "Alice private conversation" });
  const alice = store.taskByThread(bot.id, bot.threadId)!;
  const bob = store.createTask(bot.id, "Bob private conversation", false, undefined, undefined, undefined, BOB)!;
  const selections = new Map<string, string>();
  const holds = new Set<string>();
  const turnContinuationPending = (threadId: string) => holds.has(threadId);
  const selectionKey = (botId: string, viewerId: string) => JSON.stringify([botId, viewerId]);
  const effectiveBotOwner = (record: BotRecord) => resolveBotOwner(record, ALICE);
  const { wireBot, wireTask, listedTasks } = createBotWireViews({
    store,
    externalRuntime: id => external && id === bot.id,
    threadsWithActiveCoordination: () => new Set(),
    cacheKeepWarmStatus: () => undefined,
    turnContinuationPending,
    approvalLevelOf: () => null,
    threadBusy: () => false,
    outstandingDirect: () => [],
    botMainThread: () => bot.threadId,
    workFolderFor: () => ({}),
    isOrganization: () => false,
    defaultTurnPayerFor: () => "owner",
  });
  const selectors = {
    wireTask,
    listedTasks,
    viewerBotActivity: createViewerBotActivity(() => ({
      store, viewerSelections: selections, turnContinuationPending, HELD_ACTIVITY, effectiveBotOwner, selectionKey,
    })),
  };
  const activity = (person: string) => selectors.viewerBotActivity(bot, person);
  const select = (person: string, threadId: string) => selections.set(selectionKey(bot.id, person), threadId);
  const project = (person: string, fromFrame = false) => {
    const mine = viewerThread({ tasks: store.tasks(bot.id), viewerId: person, botOwnerPrincipalId: ALICE,
      current: bot.threadId, selected: selections.get(selectionKey(bot.id, person)) })!;
    const task = selectors.wireTask(store.taskByThread(bot.id, mine)!, model);
    // GET /api/bots projects the selected task first; SSE starts with the
    // bot's global selection. Both then use the same viewer activity.
    const record = fromFrame ? bot : store.projectBotForTask(bot.id, mine)!;
    return narrowBotForViewer({ ...record, mainThreadId: bot.threadId,
      messages: [{ id: "private-message", text: record.threadId === bob.threadId ? "Bob private text" : "Alice private text" }],
      tasks: selectors.listedTasks(record.threadId, store.tasks(bot.id)).map((entry) => selectors.wireTask(entry, model)),
    }, { viewerId: person, botOwnerPrincipalId: ALICE, mine, mineTask: { ...task }, mineWireTask: { ...task }, activity: activity(person) });
  };
  return { wireBot, store, bot, alice, bob, holds, selectors, activity, select, project };
}

beforeEach(() => rmSync(DATA_DIR, { recursive: true, force: true }));

describe("a viewer's scheduled continuation", () => {
  it.each(["alice", "bob"] as const)("keeps %s working through the hold, without exposing it to the other person", (owner) => {
    const f = fixture();
    const own = owner === "alice" ? f.alice : f.bob;
    const person = owner === "alice" ? ALICE : BOB;
    const other = owner === "alice" ? BOB : ALICE;
    f.holds.add(own.threadId);
    // A hold is wire state, not a live turn in the store.
    expect(f.store.activityOf(f.bot.id, () => true)).toEqual({ activity: "idle", busy: false });
    expect(f.selectors.wireTask(own, model)).toMatchObject({ activity: "working", busy: true });
    expect(f.activity(person)).toEqual({ activity: "working", busy: true });
    expect(f.project(person)).toMatchObject({ activity: "working", busy: true });
    expect(f.project(person, true)).toMatchObject({ activity: "working", busy: true });
    expect(f.activity(other)).toEqual({ activity: "idle", busy: false });
    const privateView = f.project(other);
    expect(privateView).toMatchObject({ activity: "idle", busy: false });
    expect(f.project(other, true)).toMatchObject({ activity: "idle", busy: false });
    expect(privateView.tasks.map((task) => task.threadId)).not.toContain(own.threadId);
    expect(JSON.stringify(privateView)).not.toContain(owner === "alice" ? "Alice private" : "Bob private");
    f.holds.delete(own.threadId);
    expect(f.activity(person)).toEqual({ activity: "idle", busy: false });
    expect(f.project(person)).toMatchObject({ activity: "idle", busy: false });
  });

  it("counts another visible thread owned by the viewer while their selected conversation is idle", () => {
    const f = fixture();
    const sibling = f.store.createTask(f.bot.id, "Alice other work", false, undefined, undefined, undefined, ALICE)!;
    f.select(ALICE, f.alice.threadId);
    f.holds.add(sibling.threadId);
    expect(f.project(ALICE)).toMatchObject({ threadId: f.alice.threadId, activity: "working", busy: true });
    expect(f.project(BOB)).toMatchObject({ threadId: f.bob.threadId, activity: "idle", busy: false });
  });

  it("counts a hidden hold only for its owner who explicitly selected that thread", () => {
    const f = fixture();
    const hidden = f.store.createTask(f.bot.id, "Alice hidden work", false, undefined, undefined, undefined, ALICE, undefined, true)!;
    f.holds.add(hidden.threadId);
    expect(f.activity(ALICE)).toEqual({ activity: "idle", busy: false });
    f.select(BOB, hidden.threadId);
    expect(f.activity(BOB)).toEqual({ activity: "idle", busy: false });
    expect(f.project(BOB).tasks.map((task) => task.threadId)).not.toContain(hidden.threadId);
    f.select(ALICE, hidden.threadId);
    expect(f.project(ALICE)).toMatchObject({ threadId: hidden.threadId, activity: "working", busy: true });
    expect(f.project(ALICE).tasks.map((task) => task.threadId)).toContain(hidden.threadId);
    f.select(ALICE, f.alice.threadId);
    expect(f.project(ALICE)).toMatchObject({ activity: "idle", busy: false });
    expect(f.project(ALICE).tasks.map((task) => task.threadId)).not.toContain(hidden.threadId);
  });

  it("never counts a routine execution as bot-wide work, even when selected or held", () => {
    const f = fixture();
    for (const person of [ALICE, BOB]) {
      const run = f.store.createTask(f.bot.id, "Routine run", false, undefined, undefined, undefined, person)!;
      f.store.patchTask(f.bot.id, run.threadId, { routineRunId: "fixture-run" });
      f.store.setTaskActivity(f.bot.id, run.threadId, "working");
      f.holds.add(run.threadId);
      f.select(person, run.threadId);
      expect(f.activity(person)).toEqual({ activity: "idle", busy: false });
      expect(f.project(person)).toMatchObject({ activity: "idle", busy: false });
    }
  });

  it("keeps the viewer's real waiting activity ahead of a hold, never the other person's", () => {
    const f = fixture();
    f.store.setTaskActivity(f.bot.id, f.alice.threadId, "waiting-on-you");
    f.holds.add(f.alice.threadId);
    expect(f.activity(ALICE)).toEqual({ activity: "waiting-on-you", busy: true });
    expect(f.project(ALICE)).toMatchObject({ activity: "waiting-on-you", busy: true });
    expect(f.project(BOB)).toMatchObject({ activity: "idle", busy: false });
  });
});

it("exposes only the Research restriction for an external bot", () => {
  const { bot, wireBot } = fixture(true);
  expect(wireBot(bot).researchUnavailable).toBe(true);
});

it("reports the last workspace or successful switch per thread without pinning it", () => {
  const { store, alice, bob, selectors } = fixture();
  const read = () => selectors.wireTask(alice, model);
  alice.autoWorkspace = "this_computer";
  expect(read().autoStartPreference).toBe("this_computer");
  expect(read().lastAutoPlace).toBeUndefined();
  store.appendMessage(alice.threadId, { role: "bot", kind: "activity", tool: { name: workspaceLineName({ target: "cloud" }), ok: true } });
  const move = store.appendMessage(alice.threadId, { role: "bot", kind: "activity", tool: {
    name: "sagax-computer__computer_select", input: '{"target":"this_computer"}', ok: false,
  } });
  expect(read().lastAutoPlace).toBe("cloud");
  store.patchMessage(alice.threadId, move.id, { tool: { ...move.tool!, ok: true } });
  expect(read().lastAutoPlace).toBe("this_computer");
  expect(read().surface).toBeUndefined();
  expect(selectors.wireTask(bob, model).lastAutoPlace).toBeUndefined();
});
