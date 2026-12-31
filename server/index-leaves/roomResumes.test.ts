// A room turn started again later (a free computer, a call that ended) goes on for the
// person the first one worked for, whoever wrote in the room meanwhile.
import { describe, expect, it, vi } from "vitest";

import { roomTurnAsker, type RoomWork } from "../turns/room-work-asker.ts";
import { createDispatchComputerResume } from "./dispatchComputerResume.ts";
import { createDispatchTeamSetupResume } from "./dispatchTeamSetupResume.ts";
import { createDispatchSecretResume, createWakeFromOutbound, outboundRows } from "./dispatchSecretResume.ts";

function room(call: Record<string, unknown> = {}) {
  const rows = [
    { id: "m1", role: "user", kind: "text", sender: { id: "ada" } }, { id: "m2", role: "user", kind: "text", sender: { id: "ben" } },
    { id: "call", role: "bot", kind: "text", parentId: "m2", ...call },
  ];
  const run = vi.fn(async (..._args: any[]) => true);
  const host: Record<string, any> = {
    DATA_DIR: "/nonexistent", IDENTITY: { kind: "perspicax" }, principals: { byId: (id: string) => ({ id }) },
    connectorThread: () => ({ group: { id: "g" }, bot: { busy: false } }), canAdmitDirectTurn: () => true, secretMessage: () => undefined,
    beginGroupTurnOperation: () => ({}), finishGroupTurnOperation: () => {}, groupQueues: new Map(), runGroupMemberTurn: run,
    botmailConfined: { goesOn: () => {}, setOff: () => ({}) }, coordinator: { node: () => undefined },
    store: { messagesFor: () => rows, activePath: () => rows, messageById: (_thread: string, id: string) => rows.find((row) => row.id === id) ?? null },
  };
  host.dispatchSecretResume = createDispatchSecretResume(() => host);
  /** Whom the turn that was started speaks for. */
  const asker = async () => {
    await host.groupQueues.get("room");
    const args = run.mock.calls[0]!;
    return roomTurnAsker(host, { threadId: "room", groupId: "g", cardId: args[14] as string, work: args[15] as RoomWork });
  };
  return { host, asker };
}
const ada = { origin: "person", principalId: "ada", groupId: "g" };

describe("a room turn started again", () => {
  it("when its computer is free", async () => {
    const { host, asker } = room();
    createDispatchComputerResume(() => host)({ botId: "b1", threadId: "room", resource: "seat", generation: "g1", work: { askedIn: "m1" } });
    expect((await asker()).speaker).toEqual(ada);
  });

  it("when a call it placed ends", async () => {
    const append = vi.fn((_thread: string, message: any) => message);
    const rows = outboundRows({ appendMessage: append } as any, () => ({ askedIn: "m1" }));
    const { roomWork } = rows.appendMessage("room", { role: "bot", kind: "text", outbound: { kind: "call" } } as any);
    expect(rows.appendMessage("room", { role: "bot", kind: "text", outbound: { kind: "call", result: {} } } as any).roomWork).toEqual({});
    expect(outboundRows({ appendMessage: append } as any, () => undefined).appendMessage("own", { role: "bot", kind: "text", outbound: { kind: "call" } } as any)).not.toHaveProperty("roomWork");
    const { host, asker } = room({ roomWork });
    createWakeFromOutbound(() => host, (() => undefined) as any)("b1", "room", "call", "The call ended.");
    expect((await asker()).speaker).toEqual(ada);
  });

  it("when its team setup is decided", async () => {
    const { host, asker } = room({ card: { teamSetupRequest: { result: { state: "denied" } } }, roomWork: { askedIn: "m1" } });
    Object.assign(host, { teamSetupResumeGenerations: new Map(), pendingTeamSetupResumes: new Map(), groupProviderHandshakeStarted: () => {}, groupProviderHandshakeSettled: () => {} });
    createDispatchTeamSetupResume(() => host)({ request: { requestId: "r", botId: "b1", threadId: "room", result: { state: "denied" } }, messageId: "call", generation: 0 });
    expect((await asker()).speaker).toEqual(ada);
  });

  it("speaks for nobody when neither says who asked", async () => {
    const { host, asker } = room();
    createWakeFromOutbound(() => host, (() => undefined) as any)("b1", "room", "call", "The call ended.");
    expect(await asker()).toMatchObject({ unknown: true, speaker: { origin: "person" } });
  });
});
