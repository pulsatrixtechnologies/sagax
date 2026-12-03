import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

import type { CoordinatorHost, HandoffView, RoomAddress } from "../coordinator.ts";
import { RuntimeCoordinator } from "../runtime-coordinator.ts";
import { canOnThread, threadOwner } from "../threads/thread-privacy.ts";
import { queuedBehindPersonText } from "./waiting-on-person.ts";
import { createAuthzViewerFromId } from "../index-leaves/authzViewerFromId.ts";
import { createCoordinatorSlotUse } from "../index-leaves/coordinatorSlotUse.ts";
import { createGroupVisible } from "../index-leaves/groupVisible.ts";
import { createNoteQueuedBehindPerson } from "../index-leaves/noteQueuedBehindPerson.ts";
import { createQueuedBehindPerson } from "../index-leaves/queuedBehindPerson.ts";
import { createQueuedStatus } from "../index-leaves/queuedStatus.ts";

// Compose the actual host admission/receipt functions (index-leaves/ since
// #1388, queuedStatus since upstream #7810) with the actual runtime coordinator. DEL-08 must keep the waiting receipt while it uses
// slotUse instead of busy, including the source person's private audience. Who reads a room is the real rule
// (groupVisible over authz, a person marked out reads nothing); a bot's thread is read as index.ts botThreadReadable
// reads it (canOnThread).

interface Options {
  organization?: boolean;
  /** The request came from a room (shared-room), not from Clive's own thread. */
  room?: boolean;
  /** #7810: the work is handed INTO shared-room, where it waits on the room; else into Mira's own thread. */
  into?: boolean;
  /** Who is recorded on Clive's source thread; null: no one, so it follows Clive's owner. */
  sourcePerson?: string | null;
  /** Clive's owner: someone else's bot shared with Alice by default. */
  chiefOwner?: string;
  cardOwner?: string;
  /** Alice still holds Mira (bot.use). */
  readable?: boolean;
  confidential?: boolean;
  revoked?: boolean;
  card?: boolean;
  opsRoomRevoked?: boolean;
  /** Who sees the ops room, the other room Mira may be speaking in (#7810). */
  opsRoom?: readonly string[];
  /** The people of shared-room: Alice and Bob on an organization server; on a solo server none but its operator, who
   * reads every room and is listed in none. */
  sourceRoom?: readonly string[];
  /** People marked out (disabledAt): authz opens nothing to them until they sign in again. */
  out?: readonly string[];
  /** People erased (erasedAt): they can never sign in again and do not count toward operatorAlone. */
  erased?: readonly string[];
  /** On a solo server, people on record beside its operator and those its rooms list (a guest signed out, in no room).
   * An organization server holds every one of PEOPLE. */
  people?: readonly string[];
}

const PEOPLE = ["operator", "alice", "bob", "carol", "guest", "bot-owner", "mira-owner", "admin"];
const use = (person: string) => ({ target: `user:${person}`, level: "use", by: "owner", at: 0 });

function fixture(options: Options = {}) {
  const from: RoomAddress = { botId: "chief", threadId: "source", ...(options.room ? { groupId: "shared-room" } : {}) };
  const target: RoomAddress = { botId: "mira", threadId: "queued-work", ...(options.into ? { groupId: "shared-room" } : {}) };
  const bots = new Map<string, Record<string, any>>([
    ["chief", { id: "chief", name: "Clive", color: "blue", ownerUserId: options.chiefOwner ?? "bot-owner", grants: [use("alice")] }],
    ["mira", { id: "mira", name: "Mira", color: "green", ownerUserId: "mira-owner", grants: [...(options.readable === false ? [] : [use("alice")]), use("bot-owner")] }],
  ]);
  const sourceTask = { threadId: "source", ...(options.sourcePerson === null ? {} : { ownerPrincipalId: options.sourcePerson ?? " Alice " }) };
  const cardTask = { threadId: "private-card", title: "Private deployment", ownerPrincipalId: options.cardOwner ?? "alice", activity: "waiting-on-you" };
  const state = { occupied: true };
  const out = new Set(options.out ?? []);
  const erased = new Set(options.erased ?? []);
  // The server's people (its principals): a room lists only people on record.
  const people = new Set(options.organization ? PEOPLE
    : ["operator", ...(options.sourceRoom ?? []), ...(options.opsRoom ?? []), ...(options.people ?? []), ...(options.erased ?? [])]);
  const rooms = new Map<string, { id: string; name: string; threadId: string; humanIds: string[]; memberIds: string[] }>([
    ["shared-room", { id: "shared-room", name: "Shared room", threadId: "shared-room", memberIds: ["chief", "mira"],
      humanIds: [...(options.sourceRoom ?? (options.organization ? ["alice", "bob"] : []))] }],
    ["ops-room", { id: "ops-room", name: "Ops room", threadId: "ops-room", memberIds: ["mira"], humanIds: [...(options.opsRoom ?? [])] }],
  ]);
  const roomOfThread = (threadId: string) => (threadId === "shared-room" || threadId === "queued-work" ? rooms.get("shared-room")
    : threadId === "ops-room" || threadId === "ops-task" ? rooms.get("ops-room") : undefined);
  const speakers = new Map<string, { botId: string; name: string }>();
  const messages: Array<{ threadId: string; row: any }> = [];
  const runs: HandoffView[] = [];
  const context = vm.createContext({
    // one thread per bot: the leaf reads botMaxConcurrentThreads(bot, cfg)
    cfg: { threads: { maxConcurrentPerBot: 1 } }, queuedBehindPersonNoted: new Set<string>(), privateThreadOwner: threadOwner, queuedBehindPersonText,
    IDENTITY: { kind: options.organization ? "perspicax" : "local" },
    privateThreads: () => options.organization === true,
    localPrincipalId: () => "operator",
    isPrincipalId: (id: string) => PEOPLE.includes(id),
    principals: {
      list: () => [...people].map((id) => context.principals.byId(id)),
      byId: (id: string) => people.has(id) ? { id, ...(id === "operator" ? { local: true } : {}), ...(id === "admin" ? { orgRole: "admin" } : {}),
        ...(out.has(id) ? { disabledAt: 1 } : {}), ...(erased.has(id) ? { erasedAt: 1 } : {}) } : null,
    },
    personBotsReadOnly: () => false, isPeopleDmParticipant: () => false, roomSectionAccess: () => null,
    effectiveBotOwner: (bot: { ownerUserId: string }) => bot.ownerUserId,
    botThreadReadable: (bot: Record<string, any>, threadId: string, viewer: string | undefined) => !viewer || options.organization !== true
      || canOnThread(context.authzViewerFromId(viewer), "thread.read", { bot: { ownerPrincipalId: bot.ownerUserId, grants: bot.grants }, task: context.store.taskByThread(bot.id, threadId) }),
    roomHandoffProblem: (node: RoomAddress) => options.revoked ? "No route to that bot"
      : options.confidential && node.threadId === cardTask.threadId ? "A confidential thread takes no part in teammate work"
      : options.opsRoomRevoked && node.groupId === "ops-room" ? "Destination room includes another person's bot" : undefined,
    // A room's thread by its room; a teammate's own thread: a guest sees no teammate's.
    subjectSeesChannel: (subject: { id: string }, viewer: string) => {
      const room = roomOfThread(subject.id);
      return room ? context.groupVisible(room, viewer) : viewer !== "guest";
    },
    store: {
      bot: (id: string) => bots.get(id),
      tasks: (id: string) => id === "mira" ? [cardTask] : [sourceTask],
      taskByThread: (_id: string, threadId: string) => threadId === "source" ? sourceTask : threadId === cardTask.threadId ? cardTask : undefined,
      appendMessage: (threadId: string, row: unknown) => messages.push({ threadId, row }),
      group: (id: string) => rooms.get(id),
      groupByThread: roomOfThread,
    },
    reviewHolds: () => false,
    // a root parked at the computer wait ceiling (#1651, #2204): none here,
    // so slotUse reaches the slot math and the receipt (#4494)
    parkedSeats: new Map<string, unknown>(), turnResources: { free: () => true },
    threadBusy: (_id: string, threadId: string) => state.occupied && threadId === cardTask.threadId,
    activeGroupTurnForBot: () => undefined,
    botAtThreadCapacity: () => state.occupied,
    botBusyThreadCount: () => state.occupied ? 1 : 0,
    openPersonCard: (threadId: string) => options.card !== false && state.occupied && threadId === cardTask.threadId ? { kind: "approval" } : undefined,
    // The server's room speakers: the real room reason reads them, behind the real guard (sourceSees).
    groupSpeakers: speakers,
  });
  const leafHost = () => context as Record<string, any>;
  context.authzViewerFromId = createAuthzViewerFromId(leafHost);
  context.groupVisible = createGroupVisible(leafHost);
  context.queuedBehindPerson = createQueuedBehindPerson(leafHost);
  context.noteQueuedBehindPerson = createNoteQueuedBehindPerson(leafHost);
  context.slotUse = createCoordinatorSlotUse(leafHost);
  context.status = createQueuedStatus(leafHost);
  const host: CoordinatorHost = {
    validate: () => undefined,
    busy: (node) => { if (!node.groupId) throw new Error("Direct admission must use slotUse"); return state.occupied; },
    slotUse: (node) => context.slotUse(node),
    run: async (node) => { runs.push(node); return { ok: true, text: `${node.botId} done` }; },
    park: () => {}, report: () => {}, changed: () => {},
    names: (node, parent) => ({ requester: parent?.botId ?? "alice", assignee: node.botId, person: "alice" }),
    levelOf: () => ({ level: "ask" }), chiefOf: () => false,
  };
  const coordinator = new RuntimeCoordinator({ dataDir: ":memory:", host });
  context.coordinator = coordinator;
  const child = coordinator.enqueue(from, "source-generation", undefined, target, "work", "Update the changelog", false, false, "Ship it",
    undefined, { kind: "user", request: "Ship it" }).node;
  coordinator.sourceSettled("source-generation", true);
  return { coordinator, child, messages, runs, state, speakers, rooms, bots, out, people, context,
    status: () => context.status(coordinator.node(child.id)), reads: (room: string, person: string) => context.groupVisible(rooms.get(room), person) };
}

const NAMED_RECEIPT = {
  role: "bot", kind: "activity", from: { botId: "mira", name: "Mira", color: "green" },
  tool: { name: 'Queued for @Mira behind your approval in “Private deployment”', ok: true },
  threadRef: { botId: "mira", threadId: "private-card", title: "Private deployment" },
};
const GENERIC_RECEIPT = { role: "bot", kind: "activity", from: { botId: "mira", name: "Mira", color: "green" },
  tool: { name: "Queued for @Mira, who's waiting on a person", ok: true } };

it("keeps a parked shared VM turn queued while the person holds its desktop", async () => {
  const { coordinator, child, context, runs, state } = fixture();
  try {
    state.occupied = false;
    context.parkedSeats.set(child.id, "computer:vm:shared");
    const snapshot = vi.fn(() => ({ held: true }));
    context.computerControl = { snapshot };
    coordinator.tick();
    expect(coordinator.node(child.id)).toMatchObject({ status: "queued", executions: 0 });
    expect(runs).toHaveLength(0);
    snapshot.mockReturnValue({ held: false });
    coordinator.tick();
    await vi.waitFor(() => expect(runs[0]?.id).toBe(child.id));
  } finally { coordinator.close(); }
});

describe("runtime admission queued behind a person's card", () => {
  it.each([
    // D-20261130-027: a solo server whose one person is its operator names the card, as main did; the receipt is
    // written once and the work still waits for the slot.
    ["solo direct", {}, NAMED_RECEIPT],
    ["solo room", { room: true }, NAMED_RECEIPT],
    // A second person on record, signed out and in no room: nothing is named.
    ["solo direct with a guest", { people: ["guest"] }, GENERIC_RECEIPT],
    ["the private source's actual owner", { organization: true }, NAMED_RECEIPT],
  ] as const)("keeps %s informed once, then dispatches only after the slot is free", async (_name, options, receipt) => {
    const f = fixture(options);
    try {
      f.coordinator.tick(); f.coordinator.tick();
      expect(f.coordinator.node(f.child.id)).toMatchObject({ status: "queued", executions: 0 });
      expect(f.runs).toEqual([]);
      expect(f.messages).toEqual([{ threadId: "source", row: receipt }]);
      expect(f.status()).toBe(receipt === NAMED_RECEIPT
        ? 'waiting for a free slot: that teammate is waiting on the person\'s approval in its thread "Private deployment"; tell the person to open it'
        : "waiting for a free slot: that teammate is waiting on a person");
      f.state.occupied = false;
      for (let i = 0; i < 4; i++) { f.coordinator.tick(); await new Promise<void>(resolve => setImmediate(resolve)); }
      expect(f.coordinator.node(f.child.id)).toMatchObject({ status: "completed", executions: 1 });
      expect(f.runs.map(node => node.botId)).toEqual(["mira", "chief"]);
      expect(f.coordinator.all()).toHaveLength(2);
      expect(f.messages).toHaveLength(1);
    } finally { f.coordinator.close(); }
  });

  it.each([
    ["another person's card", { cardOwner: "bob" }],
    ["revoked read access", { readable: false }],
    ["a shared room's audience", { room: true }],
    ["a confidential card thread", { confidential: true }],
    ["a confidential solo direct thread", { organization: false, confidential: true }],
    ["a confidential solo thread from a room", { organization: false, room: true, confidential: true }],
    // #7810 second review: a solo server keeps no private threads, yet its room's guest reads the receipt.
    ["a solo room's guest", { organization: false, room: true, sourceRoom: ["guest"] }],
  ] as const)("never exposes %s in a receipt or requester context", (_name, options) => {
    const f = fixture({ organization: true, ...options });
    try {
      f.coordinator.tick(); f.coordinator.tick();
      expect(f.coordinator.node(f.child.id)).toMatchObject({ status: "queued", executions: 0 });
      expect(f.runs).toEqual([]);
      expect(f.messages).toEqual([{ threadId: "source", row: GENERIC_RECEIPT }]);
      expect(JSON.stringify(f.messages)).not.toMatch(/Private deployment|private-card/);
      expect(f.status()).toBe("waiting for a free slot: that teammate is waiting on a person");
    } finally { f.coordinator.close(); }
  });

  it("names the member whose turn holds the room a queued hand-off waits on (#7810)", () => {
    const f = fixture({ room: true, into: true, card: false });
    try {
      f.coordinator.tick(); f.coordinator.tick();
      expect(f.coordinator.node(f.child.id)).toMatchObject({ status: "queued", executions: 0, groupId: "shared-room" });
      // Nothing names the wait yet: the generic line, as it was before.
      expect(f.status()).toBe("waiting for that teammate to be free");
      f.speakers.set("queued-work", { botId: "mira", name: "Mira" });
      expect(f.status()).toBe("waiting for Mira to finish its turn in this room");
      f.speakers.delete("queued-work");
      // #7810 second review: a thread no room owns is not "this room".
      f.speakers.set("mira-somewhere-else", { botId: "mira", name: "Mira" });
      expect(f.status()).toBe("waiting for Mira to finish its turn in another conversation");
    } finally { f.coordinator.close(); }
  });

  it.each([
    ["an organization server", { organization: true, opsRoom: ["alice"] }],
    ["a solo server whose one person is its operator", { organization: false }],
  ] as const)("names no other room on %s once the route from the requesting turn no longer admits it", (_name, options) => {
    const f = fixture({ ...options, opsRoomRevoked: true, into: true, card: false });
    try {
      f.coordinator.tick(); f.coordinator.tick();
      f.speakers.set("ops-task", { botId: "mira", name: "Mira" });
      if (options.organization) expect(f.reads("ops-room", "alice")).toBe(true);
      expect(f.status()).toBe("waiting for Mira to finish its turn in another room");
    } finally { f.coordinator.close(); }
  });

  it("names no teammate once the route is revoked", () => {
    const f = fixture({ organization: true, revoked: true });
    try {
      f.coordinator.tick();
      expect(f.messages).toEqual([]);
      expect(f.status()).toBe("waiting for that teammate to be free");
    } finally { f.coordinator.close(); }
  });
});

type Fixture = ReturnType<typeof fixture>;

/** The status lines as produced now: C, the card's; A, Mira speaking in another room; B, in a thread no room owns. */
function linesNow(card: Fixture, room: Fixture) {
  room.speakers.clear();
  room.speakers.set("ops-task", { botId: "mira", name: "Mira" });
  const anotherRoom = room.status();
  room.speakers.clear();
  room.speakers.set("mira-somewhere-else", { botId: "mira", name: "Mira" });
  return { cardStatus: card.status(), anotherRoom, anotherConversation: room.status() };
}

/** What a queued line names in the requesting conversation, for the three places: C, the thread of the card Mira waits
 * on (the receipt and the status line); A, another room Mira speaks in; B, a thread no room owns. `before` runs once
 * the request is queued, before anything is written; `later` once all of it is written (the receipt stays; the
 * requesting bot repeats the status line in the conversation): whoever joins the conversation then reads what was
 * written, and `after` holds the lines produced from then on. */
function namedPlaces(options: Options, hooks: { before?: (card: Fixture, room: Fixture) => void; later?: (card: Fixture, room: Fixture) => void } = {}) {
  const card = fixture(options);
  const room = fixture({ ...options, into: true, card: false });
  try {
    hooks.before?.(card, room);
    card.coordinator.tick(); card.coordinator.tick();
    room.coordinator.tick(); room.coordinator.tick();
    const written = { receipts: [...card.messages], ...linesNow(card, room) };
    hooks.later?.(card, room);
    return { ...written, after: linesNow(card, room), card, room };
  } finally { card.coordinator.close(); room.coordinator.close(); }
}

function expectLines(lines: ReturnType<typeof linesNow>, named: boolean) {
  expect(lines.cardStatus).toBe(named
    ? 'waiting for a free slot: that teammate is waiting on the person\'s approval in its thread "Private deployment"; tell the person to open it'
    : "waiting for a free slot: that teammate is waiting on a person");
  expect(lines.anotherRoom).toBe(named ? 'waiting for Mira to finish its turn in the room "Ops room"' : "waiting for Mira to finish its turn in another room");
  if (!named) expect(JSON.stringify([lines.cardStatus, lines.anotherRoom])).not.toMatch(/Private deployment|private-card|Ops room/);
  // B: a thread no room owns is never named, in any row.
  expect(lines.anotherConversation).toBe("waiting for Mira to finish its turn in another conversation");
}

function expectNamed(places: ReturnType<typeof namedPlaces>, named: boolean) {
  expect(places.receipts).toEqual([{ threadId: "source", row: named ? NAMED_RECEIPT : GENERIC_RECEIPT }]);
  if (!named) expect(JSON.stringify(places.receipts)).not.toMatch(/Private deployment|private-card/);
  expectLines(places, named);
}

/** A guest joins the server, and the room that holds Clive (so Clive's threads are open to them). */
const guestJoins = (card: Fixture, room: Fixture) => {
  for (const f of [card, room]) { f.people.add("guest"); f.rooms.get("shared-room")!.humanIds.push("guest"); }
};

// PR #5798, third review: the table of cases. A place is written into what other people read only when everyone who
// reads the requesting conversation, now or later, reads it too; in doubt it is not. The owner's one exception, a solo
// server whose one person is its operator, is rows 6, 8, 13 and 15 (D-20261130-027). One row per reader of the source;
// each checks the three places through the one guard (sourceSees), for the receipt, the status and the prompt line.
describe("who may read a place a queued line names (PR #5798 table)", () => {
  it("row 1, organization, a bot's own thread: its recorded person, who reads both places, sees them named", () => {
    const places = namedPlaces({ organization: true, chiefOwner: "alice", opsRoom: ["alice"] });
    expect(places.card.reads("ops-room", "alice")).toBe(true);
    expectNamed(places, true);
  });

  it("row 2, organization, a bot's own thread: its person, marked out, reads nothing now, so nothing is named", () => {
    const places = namedPlaces({ organization: true, chiefOwner: "alice", opsRoom: ["alice"], out: ["alice"] });
    expect(places.card.reads("ops-room", "alice")).toBe(false);
    expectNamed(places, false);
  });

  it("row 3, organization, a shared bot's thread of a member: its owner reads neither the thread nor the places, and does not count", () => {
    const places = namedPlaces({ organization: true, chiefOwner: "bot-owner", opsRoom: ["alice"] });
    expect(places.card.reads("ops-room", "bot-owner")).toBe(false);
    expectNamed(places, true);
  });

  it("row 4, organization, a thread with no person of its own follows its bot's owner (main's fallback): named when that owner reads both", () => {
    const places = namedPlaces({ organization: true, sourcePerson: null, chiefOwner: "bot-owner", cardOwner: "bot-owner", opsRoom: ["bot-owner"] });
    expect(places.card.reads("ops-room", "bot-owner")).toBe(true);
    expectNamed(places, true);
  });

  it("row 5, organization, a bot's own thread: an admin or a manager reads no private thread and does not count", () => {
    const places = namedPlaces({ organization: true, chiefOwner: "alice", opsRoom: ["alice"] });
    expect(places.card.reads("ops-room", "admin")).toBe(false);
    expectNamed(places, true);
  });

  // D-20261130-027: a solo server whose one person is its operator names both places as main did, from a bot's own
  // thread (row 6) and from a room (row 13), while the route admits them. From the moment a second person exists on the
  // server, signed out or marked out included, nothing is named (rows 7, 8, 14, 15).
  const SOLO_SOURCES = [["row 6, solo, a bot's own thread", {}], ["row 13, solo, a room", { room: true }]] as const;
  it.each(SOLO_SOURCES)("%s, on a server whose one person is its operator: both places named", (_row, source) => {
    expectNamed(namedPlaces(source), true);
  });

  it.each(SOLO_SOURCES)("%s, once a second person exists, signed out in no room or marked out: not named", (_row, source) => {
    for (const second of [{ people: ["guest"] }, { people: ["guest"], out: ["guest"] }]) {
      const places = namedPlaces({ ...source, ...second });
      expect(places.card.reads("shared-room", "guest")).toBe(false);
      expectNamed(places, false);
    }
  });

  it.each(SOLO_SOURCES)("%s, operator plus one erased person: alone (erased never signs in again)", (_row, source) => {
    expectNamed(namedPlaces({ ...source, erased: ["guest"] }), true);
  });

  it("row 7, solo, a bot's own thread a guest reads through a room that holds the bot: not named, even when the guest reads both", () => {
    const places = namedPlaces({ sourceRoom: ["guest"], opsRoom: ["guest"] });
    expect(places.card.reads("shared-room", "guest")).toBe(true);
    expect(places.card.reads("ops-room", "guest")).toBe(true);
    expectNamed(places, false);
  });

  it.each([
    ["row 8, solo, a bot's own thread", {}],
    ["row 15, solo, a room", { room: true }],
  ] as const)("%s: a guest added after the request finds no place named in any line produced once they exist", (_row, source) => {
    // Added before anything is written: the receipt and every line name nothing.
    const early = namedPlaces(source, { before: guestJoins });
    expect(early.card.reads("shared-room", "guest")).toBe(true);
    expectNamed(early, false);
    // Added once the receipt is written: it stays as written while the operator was alone (the risk the owner
    // accepted, D-20261130-027); every line produced after names nothing.
    const late = namedPlaces(source, { later: guestJoins });
    expect(late.card.reads("shared-room", "guest")).toBe(true);
    expectNamed(late, true);
    expectLines(late.after, false);
  });

  it("row 9, organization, a room whose members all read both places: another room is not named, a private card never (main)", () => {
    const places = namedPlaces({ organization: true, room: true, opsRoom: ["alice", "bob"] });
    expect(places.card.reads("ops-room", "bob")).toBe(true);
    expectNamed(places, false);
  });

  it("row 10, organization, a room with a member marked out, who reads it all again at the next sign-in: not named", () => {
    const places = namedPlaces({ organization: true, room: true, opsRoom: ["alice"], out: ["bob"] });
    expect(places.card.reads("shared-room", "bob")).toBe(false);
    places.card.out.delete("bob");
    expect(places.card.reads("shared-room", "bob")).toBe(true);
    expect(places.card.reads("ops-room", "bob")).toBe(false);
    expectNamed(places, false);
  });

  it("row 11, organization, a room: a member added later reads the whole history, and finds no name", () => {
    const places = namedPlaces({ organization: true, room: true, opsRoom: ["alice", "bob"] }, { later: (card, room) => {
      for (const f of [card, room]) f.rooms.get("shared-room")!.humanIds.push("carol");
    } });
    expect(places.card.reads("shared-room", "carol")).toBe(true);
    expect(places.card.reads("ops-room", "carol")).toBe(false);
    expectNamed(places, false);
  });

  it("row 12, organization, a room that holds a shared bot: its owner reads the room only as a member, and nothing is named", () => {
    const places = namedPlaces({ organization: true, room: true, sourceRoom: ["alice", "bot-owner"], opsRoom: ["alice", "bot-owner"] });
    expect(places.card.reads("shared-room", "bot-owner")).toBe(true);
    expectNamed(places, false);
  });

  it("row 14, solo, a room's guest: not named, whether the guest reads the other room or not", () => {
    for (const opsRoom of [[], ["guest"]]) {
      const places = namedPlaces({ room: true, sourceRoom: ["guest"], opsRoom });
      expect(places.card.reads("ops-room", "guest")).toBe(opsRoom.length > 0);
      expectNamed(places, false);
    }
  });
});
