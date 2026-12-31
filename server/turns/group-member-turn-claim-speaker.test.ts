// upstream #7886: the claim of a room member's turn is the one place a room speaker is recorded, so the stale-speaker
// sweep depends on what it writes. Through the real claim: the entry carries its start, the sweep keeps it through
// its grace, and forgets it once nothing live holds the room any more.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createRoomSpeakerSweep, ROOM_SPEAKER_GRACE_MS, type RoomSpeaker } from "../host/room-speaker.ts";
import { createClaimRoomMemberTurn } from "./group-member-turn-launch-tools.ts";
import type { GroupMemberTurnHost } from "./group-member-turn-types.ts";
import type { RoomWork } from "./room-work-asker.ts";

const START = Date.UTC(2026, 10, 30, 15, 0, 0);
const selection = { instanceId: "engine-1", model: "model-1", auto: false };
const bot = { id: "bot-ada", name: "Ada", color: "blue", busy: false, modelSelection: selection, computer: "local", toolScope: undefined };
const room = { id: "room-1", name: "Ops room", threadId: "room-main", memberIds: [bot.id], dm: false };
const instance = { adapter: { capabilities: {} } };

function claim(speakers: Map<string, RoomSpeaker>, operation?: { humanRequestMessageId?: string }, roomWork?: RoomWork, kind = "local") {
  const patched: Array<Record<string, unknown>> = [];
  const host = {
    IDENTITY: { kind },
    DESKTOP_BRIDGE_MCP_NAME: "desktop",
    boatLifecycleBusyBots: new Set<string>(),
    builtInBrowserEnabled: () => false,
    cfg: {},
    cloudEngine: () => undefined,
    cloudPlaceRefusal: () => undefined,
    computerPlaceRefusal: () => undefined,
    connectorPlanForTurn: () => ({}),
    computerToolsRefusal: () => undefined,
    dataIntegration: () => undefined,
    groupSpeakers: speakers,
    inheritedTeamComputer: () => undefined,
    providerTransitionForTurn: () => undefined,
    registry: { get: () => instance },
    remoteComputerForTurn: () => ({ skipRemote: true }),
    resolveSurface: () => ({ computer: "local", browser: false }),
    roomRoutineSpeaker: () => undefined,
    roomStallCompletions: { register: () => () => {} },
    roomTurnApprovalMode: () => "ask",
    roomTurnBrief: () => "Check the invoices",
    coordinator: { beginTurn: vi.fn() },
    directCoordinationSettlers: new Map(),
    handoffOpener: () => undefined,
    requestWorkOrigin: ({ line }: { line?: { text: string } }) => (line ? { kind: "user", request: line.text } : { kind: "outside" }),
    store: {
      bot: (id: string) => (id === bot.id ? bot : undefined),
      group: (id: string) => (id === room.id ? room : undefined),
      groupTaskByThread: (groupId: string, threadId: string) => (groupId === room.id && threadId === room.threadId ? { threadId } : undefined),
      setActivity: () => {},
      patchGroup: (_id: string, patch: Record<string, unknown>) => { patched.push(patch); },
      activePath: () => [{ id: "older", role: "user", kind: "text", text: "Draw a kite" }, { id: "later", role: "user", kind: "text", text: "Thanks everyone" }],
      appendMessage: () => {},
    },
    toolScopeForTurn: () => undefined,
    turnProvider: () => "local",
    watchdog: { watch: () => {} },
  } as unknown as GroupMemberTurnHost;
  const ctx: Record<string, unknown> = {
    operation, roomWork, isCancelled: () => false, bot, group: room, instance, threadId: room.threadId, orchestration: undefined,
    preparedApprovalMode: "ask", preparedSelection: selection, setupRetry: 0, runGroupMemberTurn: vi.fn(), groupId: room.id,
    botId: bot.id, hop: 0, spoken: new Set(), cardContinuation: undefined, internalGeneration: "generation-1",
    roomTurnSelection: () => selection, roomPlace: { target: "server" }, integrations: {}, roomSpeakerId: undefined,
    roomGuestConfined: false, skillAuthoringClaim: { claimed: false },
  };
  const result = createClaimRoomMemberTurn(host)(ctx);
  return { result, ctx, patched, begin: host.coordinator.beginTurn };
}

describe("a room speaker recorded by the real claim", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(START); });
  afterEach(() => { vi.useRealTimers(); });

  it("carries the time the claim took the room", () => {
    const speakers = new Map<string, RoomSpeaker>();
    const { result, ctx, patched } = claim(speakers);
    expect(result).toBeUndefined();
    expect(speakers.get(room.threadId)).toEqual({ botId: bot.id, name: "Ada", color: "blue", since: START, selection: { instanceId: "engine-1", model: "model-1" } });
    expect(ctx.roomSpeaker).toBe(speakers.get(room.threadId));
    expect(patched).toContainEqual({ busyBotId: bot.id });
  });

  it("is kept through its grace and forgotten once nothing live holds the room", () => {
    const speakers = new Map<string, RoomSpeaker>();
    claim(speakers);
    const forget = vi.fn();
    let live = true;
    const sweep = createRoomSpeakerSweep({
      speakers,
      engine: () => live, liveTurn: () => false, settling: () => false, operation: () => false, botBusy: () => false,
      now: Date.now,
      groupByThread: (threadId) => (threadId === room.threadId ? { id: room.id } : undefined),
      activeSpeaker: () => undefined,
      forget,
    });
    // Its engine runs: kept whatever the time.
    vi.setSystemTime(START + ROOM_SPEAKER_GRACE_MS * 10);
    expect(sweep.forgetStale()).toBe(0);
    // The engine is gone, the claim is fresh: setup may still be reaching it.
    live = false;
    vi.setSystemTime(START + ROOM_SPEAKER_GRACE_MS - 1);
    expect(sweep.forgetStale()).toBe(0);
    expect(speakers.has(room.threadId)).toBe(true);
    // Past the grace with nothing live: the entry the dead turn left goes, and the room is reported free.
    vi.setSystemTime(START + ROOM_SPEAKER_GRACE_MS);
    expect(sweep.forgetStale()).toBe(1);
    expect(speakers.has(room.threadId)).toBe(false);
    expect(forget).toHaveBeenCalledExactlyOnceWith(room.threadId, room.id, expect.objectContaining({ botId: bot.id, since: START }), undefined);
  });
});

// Exercise the actual claim with a previous human line still visible to an automatic round.
it("does not lend a previous person's image request to an automatic room turn", () => {
  expect(claim(new Map(), {}).begin).toHaveBeenCalledWith(expect.objectContaining({ origin: { kind: "outside" } }));
  expect(claim(new Map(), { humanRequestMessageId: "older" }).begin).toHaveBeenCalledWith(
    expect.objectContaining({ origin: expect.objectContaining({ kind: "user" }) }));
});

it("a turn that goes on for an earlier one keeps its request, not the room's latest line", () => {
  const began = (work: RoomWork) => vi.mocked(claim(new Map(), undefined, work, "perspicax").begin).mock.calls[0]![0];
  expect(began({ askedIn: "older" })).toMatchObject({ askedIn: "older", origin: { kind: "user", request: "Draw a kite" } });
  expect(began({ askedUnder: "handed" })).toMatchObject({ askedUnder: "handed", origin: { kind: "outside" } });
  expect(began({ askedIn: "" })).toMatchObject({ askedIn: "", origin: { kind: "outside" } });
});
