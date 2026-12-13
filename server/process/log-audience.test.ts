import { describe, expect, it } from "vitest";
import { logAudience } from "./log-audience.ts";
import { ServerLogRing } from "./server-log-ring.ts";

describe("conversation log formats", () => {
  const lines = (line: string, viewer: string | null, mine?: string[], roomId = "room") => {
    const ring = new ServerLogRing();
    ring.push("warn", line);
    const visible = logAudience(viewer, (id, person) => id === "private" ? "private" : id === roomId ? person === "member" : undefined, mine);
    return ring.read({ level: "warn", limit: 40, visible }).lines;
  };

  // These writers use free text, including lists and errors with no thread label.
  it.each([
    "memory upkeep: noticed 1 fact(s) for MEMORY.md, 0 for topic files and 0 for About me: Atlas (atlas) from private, room",
    "push: rate limited (question thread room)",
    "delegations.json: an item of room was skipped: invalid entry",
    "[future] atlas failed at /items/room?retry=true",
    "[future] thread=private secondary=(room)",
  ])("checks every reference in %s", line => {
    expect(lines(line, "outside")).toHaveLength(0);
    expect(lines(line, "outside", ["atlas"])).toHaveLength(0);
    expect(lines(line, null)).toHaveLength(0);
    expect(lines(line, "member")).toHaveLength(1);
  });

  it("checks an unlabelled UUID even when the own-bot grant matches", () => {
    const id = "7b508a48-3e97-4a0c-96c1-2855882338eb";
    const message = `[future] atlas: unexpected error (${id})`;
    expect(lines(message, "outside", ["atlas"], id)).toHaveLength(0);
    expect(lines(message, "member", ["atlas"], id)).toHaveLength(1);
    // Keys and paths can join an id to other words or change its case.
    expect(lines(`atlas: key_${id}_retry`, "outside", ["atlas"], id)).toHaveLength(0);
    expect(lines(`/items/${id.toUpperCase()}`, "outside", undefined, id)).toHaveLength(0);
  });

  // Server diagnostics keep the existing grant even when a new writer has no known format.
  it.each(["unknown diagnostic", "[acp] approval gate socket failed", "backup failed", "mcpServers.demo skipped"])("applies server grants to %s", message => {
    expect(lines(message, "outside")).toHaveLength(1);
    expect(lines(message, "outside", ["atlas"])).toHaveLength(0);
    expect(lines(message + " for atlas", "outside", ["atlas"])).toHaveLength(1);
  });

  it("keeps bot diagnostics visible while refusing unresolved conversation references", () => {
    expect(lines("[future] atlas failed", "outside", ["atlas"])).toHaveLength(1);
    expect(lines("push: rate limited (question thread deleted)", "outside")).toHaveLength(0);
    expect(lines("delegations.json: an item of private was skipped: invalid", "outside")).toHaveLength(1);
    expect(lines("memory upkeep: noticed 1 fact(s) for MEMORY.md, 0 for topic files and 0 for About me: Atlas (atlas) from private, deleted", "member")).toHaveLength(0);
  });

  it.each([
    "[notify] kind=question bot=atlas thread=room audience=all interrupts=yes",
    "[notice] room: ready", "[turn-timing] room: failed",
    "claude (engine): could not resume session s for thread room, starting a new one", "[safe-point] atlas/room interrupted", "[context] atlas room: folded",
    "[loop-guard] stopped: thread=room", "[limit-failover] before turn room: retry",
    "[voice-call] thread room: retry", "saved steps on room ended early",
    "rooms: dropped a stale speaker (Ada) on room", "thread=room room message from the local API",
    "[rooms] thread=room could not list the operator in room r",
  ])("checks membership for %s", line => {
    expect(lines(line, "member")).toHaveLength(1);
    expect(lines(line, "outside")).toHaveLength(0);
    expect(lines(line, null)).toHaveLength(0);
  });

  it.each([
    '[future] {"threadId":"deleted"}', "[future] roomId=deleted", "[future] conversation=deleted",
    "[notify] thread=-", "[notify] thread=", "[notify] no id", "[notify] thread=private thread=room",
    "[acp] engine turn failed: rpc none", "[voice-latency] utt=123", "[turn-trace] 12345678 first-token", "[turn-latency] engine thread=12345678",
    "room message from the local API", "[rooms] could not list the operator in room r",
  ])("withholds unresolved or mixed traces for %s", line => {
    expect(lines(line, "outside")).toHaveLength(0);
  });

  it("keeps server warnings and known private lines", () => {
    // The noun "room" is ordinary prose here, so use a distinct thread id.
    expect(lines("store: room cleanup will retry on restart", "outside", undefined, "t-room")).toHaveLength(1);
    expect(lines("[startup] closed 3 call(s) and sub-agent(s) an earlier run left open", "outside")).toHaveLength(1);
    expect(lines("[engines] ready: room", "outside")).toHaveLength(0);
    expect(lines("[notice] private: retry", "outside")).toHaveLength(1);
    expect(lines("[engines] ready", null)).toHaveLength(1);
  });
});
