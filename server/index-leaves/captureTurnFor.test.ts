import { describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";

import { captureRoomTurnFor, createCaptureTurnFor } from "./captureTurnFor.ts";
import { roomCaptureAllowed } from "./memoryUpkeepWiring.ts";

// A capture that runs late (a quiet spell, a restart days later) must anchor a
// relative day to the day the turn was said, so the turn carries its own time.
function host(path: unknown[], botPerson = "p-ada") {
  return {
    store: { activePath: () => path, botByThread: () => ({ id: "bot-1" }) },
    effectiveBotOwner: () => botPerson,
    extractTurnImages: (text: string) => ({ text }),
  };
}

describe("captureTurnFor", () => {
  const saidAt = Date.parse("2026-09-24T23:50:00");
  const path = [
    { role: "user", kind: "text", text: "I leave tomorrow", at: saidAt },
    { role: "bot", kind: "text", text: "Noted.", at: saidAt + 9_000, turnId: "turn-1" },
  ];

  it("carries the moment of the turn, from the transcript row", () => {
    const captureTurnFor = createCaptureTurnFor(() => host(path));
    expect(captureTurnFor("thread-1", "turn-1")).toMatchObject({ at: saidAt + 9_000, turnId: "turn-1" });
  });

  it("reads nothing of what a confined turn said [D-20261222-022]", () => {
    const marked = [path[0], { ...path[1], confinedTurn: true }];
    expect(createCaptureTurnFor(() => host(marked))("thread-1", "turn-1")).toBeNull();
  });

  it("still reads nothing for a turn whose reply is off the active path", () => {
    const captureTurnFor = createCaptureTurnFor(() => host(path.slice(0, 1)));
    expect(captureTurnFor("thread-1", "turn-1")).toBeNull();
  });

  it("reads nothing of a line that is not proven to be the person's, though it carries their sender", () => {
    const theirs = { ...path[0], sender: { id: "p-ada", name: "Ada" } };
    expect(createCaptureTurnFor(() => host([theirs, path[1]]))("thread-1", "turn-1")).toMatchObject({ owner: true });
    expect(createCaptureTurnFor(() => host([{ ...theirs, unproven: true, application: "Osprey Desk" }, path[1]]))("thread-1", "turn-1")).toBeNull();
  });
});

// Whose words a capture keeps as the person's own (lot 4): the person's own
// messages fill their records, someone else's fill no one's. On a server
// several people sign in to, every message carries a sender, the person's
// own included: the sender's id decides, never whether there is one.
describe("the person's own words, by the sender's id", () => {
  const turn = (sender?: { id: string; name: string }) => [
    { role: "user", kind: "text", text: "I keep bees on the roof", at: 1, ...(sender ? { sender } : {}) },
    { role: "bot", kind: "text", text: "Noted.", at: 2, turnId: "turn-1" },
  ];

  it("organization server: the person's own signed message is theirs", () => {
    const captureTurnFor = createCaptureTurnFor(() => host(turn({ id: "P-Ada", name: "Ada" }), "p-ada"));
    expect(captureTurnFor("thread-1", "turn-1")).toMatchObject({ owner: true });
  });

  it("organization server: another member's message in the bot's conversation is not the person's", () => {
    const captureTurnFor = createCaptureTurnFor(() => host(turn({ id: "p-bob", name: "Bob" }), "p-ada"));
    expect(captureTurnFor("thread-1", "turn-1")).toMatchObject({ owner: false });
  });

  it("solo server: a message with no sender is the person at this computer's, as before", () => {
    const captureTurnFor = createCaptureTurnFor(() => host(turn(), "p-ada"));
    expect(captureTurnFor("thread-1", "turn-1")).toMatchObject({ owner: true });
  });

  const room = (...senders: Array<{ id: string; name: string } | undefined>) => [
    ...senders.map((sender, i) => ({ role: "user", kind: "text", text: `line ${i}`, at: i, ...(sender ? { sender } : {}) })),
    { role: "bot", kind: "text", text: "Noted.", at: 9, turnId: "turn-1", from: { botId: "bot-1", name: "Scout" } },
  ] as never;

  it("room: another member's line keeps the whole turn from the person's records, under their own name", () => {
    const read = captureRoomTurnFor(room({ id: "p-ada", name: "Ada" }, { id: "p-bob", name: "Bob" }), "bot-1", "turn-1", "p-ada");
    expect(read).toMatchObject({ owner: false, person: "line 0" });
    expect(read?.room).toEqual([
      { by: "person", name: "Person", text: "line 0" },
      { by: "other", name: "Bob", text: "line 1" },
    ]);
  });

  it("room: nothing is read of what a confined turn said there [D-20261222-022]", () => {
    const path = room({ id: "p-ada", name: "Ada" }) as unknown as Array<Record<string, unknown>>;
    path.at(-1)!.confinedTurn = true;
    expect(captureRoomTurnFor(path as never, "bot-1", "turn-1", "p-ada")).toBeNull();
  });

  it("room: the person's own signed lines are theirs", () => {
    expect(captureRoomTurnFor(room({ id: "p-ada", name: "Ada" }), "bot-1", "turn-1", "p-ada")).toMatchObject({ owner: true, person: "line 0" });
  });

  it("room on a solo server: an unsigned line is the person's", () => {
    expect(captureRoomTurnFor(room(undefined), "bot-1", "turn-1", "p-ada")).toMatchObject({ owner: true });
  });
});

// One rule decides whether a room feeds a bot's capture: the wiring's,
// read by the server too, never a copy of it.
describe("roomCaptureAllowed", () => {
  const bag = (on: boolean) => () => ({ cfg: { features: { roomMemoryCapture: on } }, upkeepEnabled: () => true, roomFeedsBot: () => true });

  it("a member bot of a room that is not a direct message, under the server's own switch", () => {
    const bot = { id: "bot-1" };
    expect(roomCaptureAllowed(bag(true), { memberIds: ["bot-1"] }, bot)).toBe(true);
    expect(roomCaptureAllowed(bag(false), { memberIds: ["bot-1"] }, bot)).toBe(false);
    expect(roomCaptureAllowed(bag(true), { memberIds: ["bot-2"] }, bot)).toBe(false);
    expect(roomCaptureAllowed(bag(true), { dm: true, memberIds: ["bot-1"] }, bot)).toBe(false);
    expect(roomCaptureAllowed(bag(true), { memberIds: ["bot-1"] }, null)).toBe(false);
  });

  it("the server reads that one rule and keeps no copy of it", () => {
    const server = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
    expect(server).not.toMatch(/function roomCaptureAllowed\b/);
    expect(server).toMatch(/import \{[^}]*\broomCaptureAllowed\b[^}]*\} from "\.\/index-leaves\/memoryUpkeepWiring\.ts"/);
  });
});
