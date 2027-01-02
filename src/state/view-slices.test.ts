import { describe, expect, it } from "vitest";
import { initialState, type AppState, type Bot } from "./store/model";
import { botRoutineRuns, equalRows, peerBots, peerGroups } from "./view-slices";
const bot = { id: "osprey", name: "Osprey", threadId: "main", color: "blue", messages: [], ownerUserId: "owner-a", hidden: false, grants: [], tasks: [{ threadId: "main", title: "Conversation", createdAt: 1 }] } as unknown as Bot;
const state = { ...initialState, bots: [bot] };
describe("peer profile subscriptions", () => {
  it("ignores another thread's transcript while retaining navigation and profile changes", () => {
    const first = peerBots(state);
    expect(equalRows(first, peerBots({ ...state, bots: [{ ...bot, messages: [{ id: "m", role: "bot", kind: "text", text: "Streaming", at: 1 }] }] }))).toBe(true);
    expect(equalRows(first, peerBots({ ...state, bots: [{ ...bot, tasks: bot.tasks!.map((task) => ({ ...task, updatedAt: 99 })) }] }))).toBe(true);
    expect(equalRows(first, peerBots({ ...state, bots: [{ ...bot, name: "Wren" }] }))).toBe(false);
    expect(equalRows(first, peerBots({ ...state, bots: [{ ...bot, tasks: [] }] }))).toBe(false);
  });
  it("keeps the history of a routine moved to this bot and excludes unrelated runs", () => {
    const routines = [{ id: "owned", botId: bot.id }, { id: "other", botId: "wren" }] as AppState["routines"];
    const routineRuns = [
      { id: "history", routineId: "owned", botId: "wren" },
      { id: "here", routineId: "other", botId: bot.id },
      { id: "unrelated", routineId: "other", botId: "wren" },
    ] as AppState["routineRuns"];
    expect(botRoutineRuns({ ...state, routines, routineRuns }, bot.id).map((run) => run.id)).toEqual(["history", "here"]);
  });
  it("observes access changes and removal, even when a transcript is streaming", () => {
    const first = peerBots(state);
    for (const patch of [{ hidden: true }, { ownerUserId: "owner-b" }, { grants: [{ principalId: "owner-b" }] }]) {
      expect(equalRows(first, peerBots({ ...state, bots: [{ ...bot, ...patch } as Bot] }))).toBe(false);
    }
    expect(equalRows(first, peerBots({ ...state, bots: [] }))).toBe(false);
    expect(peerGroups(initialState)).toEqual([]);
  });
});

describe("peer navigation work", () => {
  it("reads unchanged topics once across subscribers and transcript updates", () => {
    let reads = 0;
    const tasks = Array.from({ length: 2_000 }, (_, index) => ({
      threadId: String(index), createdAt: index,
      get title() { reads++; return "Report"; },
    }));
    const peer = { ...bot, tasks };
    const snapshot = { ...state, bots: [peer] };
    const first = peerBots(snapshot);
    expect(first[0]!.tasks).toHaveLength(tasks.length);
    expect(equalRows(first, peerBots(snapshot))).toBe(true);
    const streaming = { ...peer, messages: [{ id: "m", role: "bot", kind: "text", text: "Hi", at: 1 } as const] };
    expect(equalRows(first, peerBots({ ...state, bots: [streaming] }))).toBe(true);
    expect(reads).toBe(tasks.length);

    const changed = { ...tasks[0]!, title: "Renamed" };
    const next = peerBots({ ...state, bots: [{ ...peer, tasks: [changed, ...tasks.slice(1)] }] });
    expect(next[0]!.tasks![0]!.title).toBe("Renamed");
    expect(equalRows(first, next)).toBe(false);
    expect(first[0]!.tasks![0]!.title).toBe("Report");
  });

  it("reuses unchanged room profiles in the new order and exposes changed topics", () => {
    const rooms = [{ ...bot, id: "one" }, { ...bot, id: "two" }] as unknown as AppState["groups"];
    const first = peerGroups({ ...state, groups: rooms });
    const next = peerGroups({ ...state, groups: [rooms[1]!, { ...rooms[0]!, tasks: [] }] });
    expect(next[0]).toBe(first[1]);
    expect(next[1]!.tasks).toEqual([]);
    expect(first[0]!.tasks).toHaveLength(1);
    expect(equalRows(first, next)).toBe(false);
  });
});

it("compares each shared topic field once across fresh server snapshots", () => {
  let reads = 0;
  const row = () => ({ tasks: [{ get title() { reads++; return "Report"; } }] });
  expect(equalRows([row()], [row()])).toBe(true);
  expect(reads).toBe(2);
  const ada = { name: "Ada" };
  const hidden = { ...ada, hidden: true };
  const absent = { ...ada, hidden: undefined };
  expect(equalRows([ada], [absent])).toBe(true);
  expect(equalRows([ada], [hidden])).toBe(false);
  expect(equalRows([hidden], [ada])).toBe(false);
});
