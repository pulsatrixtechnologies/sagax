import { describe, expect, it } from "vitest";

import type { AutoComputerState } from "../computer/auto-computer.ts";
import type { TurnComputer } from "../computer/device-choice.ts";
import { callDesktopOrMove, type DesktopMoveDeps } from "./desktop-order-move.ts";
import { workspaceLineName } from "../../shared/workspace-line.ts";

const threadId = "thread-1";
const generation = "g1";
const laptop: TurnComputer = { key: "laptop", name: "Laptop", platform: "darwin", online: true, access: "always" };
const tower: TurnComputer = { key: "tower", name: "Tower", platform: "linux", online: true, access: "always" };

const notTaken = () => Object.assign(new Error("Your computer did not take this action. It looks offline. Nothing ran."), { status: 409, code: "not_taken" });
const denied = () => Object.assign(new Error("The person did not allow this bot to use that computer. Nothing ran."), { status: 403, code: "access_denied" });

function harness(over: Partial<AutoComputerState> = {}, answers: Array<"fail" | "ok" | "again"> = ["fail", "ok"]) {
  const auto: AutoComputerState = {
    auto: true, selected: "this_computer", routine: false, sandboxConfigured: true, desktopMounted: true,
    fromOrder: true, device: "laptop", order: ["computer:laptop", "computer:tower", "cloud"], orderKind: "asked",
    computers: [laptop, tower],
    ...over,
  };
  const workplace = { generation, decision: { principal: "ada" }, auto };
  const lines: string[] = [];
  const audits: Array<Record<string, unknown>> = [];
  const calls: string[] = [];
  let left = [...answers];
  const deps: DesktopMoveDeps = {
    desktopBridgesRequest: async () => {
      calls.push(workplace.auto?.device ?? "");
      const step = left.shift() ?? "fail";
      if (step === "ok") return { content: [{ type: "text", text: "tower" }] };
      throw notTaken();
    },
    bridgeAuditRecord: (row) => { audits.push(row); },
    turnWorkplace: () => workplace,
    turnComputers: () => [laptop, ...(over.computers ?? [tower])],
    setTurnWorkplaceDevice: (_thread, key) => { workplace.auto = { ...workplace.auto!, device: key }; },
    setTurnWorkplaceAuto: (_thread, next) => { workplace.auto = next; },
    appendMessage: (_thread, message) => {
      lines.push(String((message as { tool?: { name?: string } }).tool?.name ?? ""));
      return { id: "m1" };
    },
    appendAdminAction: (row) => { audits.push({ admin: row }); },
    auditBotTarget: () => ({ kind: "bot", id: "bot-1" }),
  };
  return { workplace, lines, audits, calls, deps };
}

const input = {
  person: "ada",
  operation: { action: "run_command" as const, command: "hostname" },
  active: () => true,
  capability: { botId: "bot-1", threadId, generation },
  detail: "run_command",
};

describe("one move when an ordered computer does not take the call", () => {
  it("retries once on the next computer and writes the existing line", async () => {
    const { workplace, lines, audits, calls, deps } = harness();
    const answer = await callDesktopOrMove(deps, input);
    expect(answer).toEqual({ content: [{ type: "text", text: "tower" }] });
    expect(calls).toEqual(["laptop", "tower"]);
    expect(workplace.auto?.orderMoved).toBe(true);
    expect(workplace.auto?.device).toBe("tower");
    expect(lines).toEqual([workspaceLineName({ target: "this_computer", fallback: { wanted: "this_computer", reason: "offline" } })]);
    expect(audits.filter((row) => row.kind === "tool").map((row) => row.ok)).toEqual([false, true]);
    expect(audits.some((row) => (row.admin as { action?: string } | undefined)?.action === "computer.switch")).toBe(true);
  });

  it("does not move a second time when the next computer also stays silent", async () => {
    const { workplace, lines, deps } = harness({}, ["fail", "again"]);
    await expect(callDesktopOrMove(deps, input)).rejects.toMatchObject({ code: "not_taken" });
    expect(workplace.auto?.device).toBe("tower");
    expect(lines).toHaveLength(1);
    await expect(callDesktopOrMove(deps, input)).rejects.toMatchObject({ code: "not_taken" });
    expect(lines).toHaveLength(1);
  });

  it("never moves a computer the person named", async () => {
    const { workplace, lines, calls, deps } = harness({ fromOrder: false, order: undefined, orderKind: undefined });
    await expect(callDesktopOrMove(deps, input)).rejects.toMatchObject({ code: "not_taken" });
    expect(calls).toEqual(["laptop"]);
    expect(lines).toEqual([]);
    expect(workplace.auto?.device).toBe("laptop");
  });

  it("moves to the cloud without rerunning the desktop tool", async () => {
    const ask: TurnComputer = { ...tower, access: "ask" };
    const { workplace, lines, calls, deps } = harness({
      orderKind: "unasked",
      computers: [laptop, ask],
    }, ["fail"]);
    deps.turnComputers = () => [laptop, ask];
    await expect(callDesktopOrMove(deps, input)).rejects.toMatchObject({ code: "not_taken" });
    expect(calls).toEqual(["laptop"]);
    expect(workplace.auto?.selected).toBe("cloud");
    expect(workplace.auto?.orderMoved).toBe(true);
    expect(lines).toEqual([workspaceLineName({ target: "cloud", fallback: { wanted: "this_computer", reason: "offline" } })]);
  });

  it("does not move when the call already names a desktop", async () => {
    const seen: string[] = [];
    const { workplace, lines, deps } = harness();
    deps.desktopBridgesRequest = async (_person, _operation, _active, _onProgress, context) => {
      seen.push(context.desktopId ?? "");
      throw notTaken();
    };
    await expect(callDesktopOrMove(deps, { ...input, desktopId: "desk-2" })).rejects.toMatchObject({ code: "not_taken" });
    expect(seen).toEqual(["desk-2"]);
    expect(workplace.auto?.device).toBe("laptop");
    expect(workplace.auto?.orderMoved).not.toBe(true);
    expect(lines).toEqual([]);
  });

  it("leaves a refusal and an unknown outcome where they are", async () => {
    const { lines, deps } = harness();
    deps.desktopBridgesRequest = async () => { throw denied(); };
    await expect(callDesktopOrMove(deps, input)).rejects.toMatchObject({ code: "access_denied" });
    expect(lines).toEqual([]);
    deps.desktopBridgesRequest = async () => { throw new Error("Your computer did not answer in time. The action's outcome is unknown; check before repeating it."); };
    await expect(callDesktopOrMove(deps, input)).rejects.toThrow(/outcome is unknown/);
    expect(lines).toEqual([]);
  });
});
