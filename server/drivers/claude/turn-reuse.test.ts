// #5658: plain Auto changes the effort from turn to turn, so a change of
// effort (with or without the model) goes to the live process, as a change of
// model alone already did. A relaunch costs the engine's whole cold start.
import { describe, expect, it, vi } from "vitest";

import { turnSwitches } from "../spawn-contract.ts";
import { tryReuseClaudeSession } from "./turn-reuse.ts";

const launch = (model: string, effort?: string, more: Record<string, unknown> = {}) => ({
  args: ["-p", "--model", model, ...(effort ? ["--effort", effort] : [])], system: "s", model, ...more,
});

async function reuse(before: ReturnType<typeof launch>, after: ReturnType<typeof launch>, answer = true) {
  const live = {
    turn: null, closing: false, sawInit: true, child: { exitCode: null }, sessionId: "s1",
    contract: before, argsKey: JSON.stringify(before), switches: turnSwitches({}),
  };
  const controlRequest = vi.fn(async (_live: unknown, _thread: string, _request: Record<string, unknown>) => answer);
  const closeSession = vi.fn();
  const warm = { args: before.args };
  const warmContracts = new Map([["t1", warm]]);
  const result = await tryReuseClaudeSession({
    turn: { warmOnly: true }, threadId: "t1", turnId: "u1", instanceId: `claude-${Math.random()}`, sessionId: null,
    contract: after, argsKey: JSON.stringify(after), sessions: new Map([["t1", live]]), active: new Map(),
    mcpServers: {}, mcpConfigPath: null, warmContracts, controlRequest, closeSession, holdWarm: vi.fn(),
  } as never);
  return { reused: result !== null, sent: controlRequest.mock.calls.map((call) => call[2]), closeSession, live, warm: warmContracts.get("t1")! };
}

describe("a live Claude process whose next turn thinks at another level", () => {
  it("is told the new level and kept", async () => {
    const run = await reuse(launch("sonnet", "low"), launch("sonnet", "high"));
    expect(run.sent).toEqual([{ subtype: "apply_flag_settings", settings: { effortLevel: "high" } }]);
    expect(run.reused).toBe(true);
    expect(run.closeSession).not.toHaveBeenCalled();
    expect(run.live.argsKey).toBe(JSON.stringify(launch("sonnet", "high")));
    // a keep-warm ping replays the launch at what the process runs now
    expect(run.warm.args).toEqual(launch("sonnet", "high").args);
  });

  it("takes a new model and a new level together", async () => {
    const run = await reuse(launch("haiku"), launch("opus", "high"));
    expect(run.sent).toEqual([{ subtype: "set_model", model: "opus" }, { subtype: "apply_flag_settings", settings: { effortLevel: "high" } }]);
    expect(run.reused).toBe(true);
    expect(run.warm.args).toEqual(launch("opus", "high").args);
  });

  it("goes back to the model's own level when the turn names none", async () => {
    const run = await reuse(launch("opus", "high"), launch("haiku"));
    expect(run.sent).toEqual([{ subtype: "set_model", model: "haiku" }, { subtype: "apply_flag_settings", settings: { effortLevel: null } }]);
    expect(run.reused).toBe(true);
    expect(run.warm.args).toEqual(launch("haiku").args);
  });

  it("is relaunched when it refuses, when more changed, or for a level it cannot take live", async () => {
    for (const run of [
      await reuse(launch("sonnet", "low"), launch("sonnet", "high"), false),
      await reuse(launch("sonnet", "low"), launch("sonnet", "high", { system: "other" })),
      await reuse(launch("sonnet", "low"), launch("sonnet", "max")),
      await reuse(launch("sonnet", "low"), launch("sonnet", "ultracode")),
    ]) {
      expect(run.reused).toBe(false);
      expect(run.closeSession).toHaveBeenCalledWith("t1", "spawn contract changed");
    }
  });
});
