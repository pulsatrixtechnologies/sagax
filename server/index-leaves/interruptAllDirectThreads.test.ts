import { describe, expect, it, vi } from "vitest";
import { failedTurnTool } from "../../shared/failed-turn.ts";
import { TurnStops } from "../turns/turn-outcome.ts";
import { createInterruptAllDirectThreads } from "./interruptAllDirectThreads.ts";

function host() {
  const rows: Array<{ threadId: string; message: any }> = [];
  const order: string[] = [];
  const turnStops = new TurnStops();
  const h = {
    coordinator: { activeDirectThreads: () => new Set<string>() },
    store: {
      tasks: () => [{ threadId: "busy", busy: true }, { threadId: "idle", busy: false }],
      taskByThread: (_botId: string, threadId: string) => ({ threadId }),
      appendMessage: (threadId: string, message: any) => { order.push(`row:${threadId}`); rows.push({ threadId, message }); return message; },
    },
    directTurnDispatchClaims: new Set<string>(),
    liveTurnByThread: new Map([["busy", "turn-7"]]),
    turnStops,
    failedTurnTool,
    cancelDirectTurnDispatch: vi.fn(),
    revokeInternalCapabilitiesForThread: vi.fn(),
    interruptDirectThread: vi.fn(async (_botId: string, threadId: string) => { order.push(`stop:${threadId}`); }),
  };
  return { h, rows, order, turnStops, interruptAll: createInterruptAllDirectThreads(() => h) };
}

// M-20261129-059: a stop the server decides says why in each conversation
describe("interruptAllDirectThreads", () => {
  it("with a cause: each stopped turn gets a failed-turn row after its stop, and its requester reads the same cause", async () => {
    const { h, rows, order, turnStops, interruptAll } = host();
    const cause = "This turn stopped: the bot's Works on changed from This computer to Off while it ran. Send your message again.";
    await interruptAll("bot-1", cause);
    expect(h.interruptDirectThread).toHaveBeenCalledTimes(1);
    expect(h.interruptDirectThread).toHaveBeenCalledWith("bot-1", "busy");
    expect(order).toEqual(["stop:busy", "row:busy"]);
    expect(rows).toEqual([{ threadId: "busy", message: { role: "bot", kind: "activity", tool: failedTurnTool(cause) } }]);
    expect(turnStops.read("busy", "turn-7")?.cause).toBe(cause);
  });

  it("without a cause (a person's Stop): no row, the Stop says it", async () => {
    const { h, rows, interruptAll } = host();
    await interruptAll("bot-1");
    expect(h.interruptDirectThread).toHaveBeenCalledWith("bot-1", "busy");
    expect(rows).toEqual([]);
  });
});
