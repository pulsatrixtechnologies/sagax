// The bridge's dead-transport watchdog, pinned at the unit level: the 45s
// e2e wait is too slow for the suite, and the property that matters is not
// the constant but the decision table — silence alone never kills, only
// silence PLUS a failed liveness probe does, and traffic always vetoes.
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";

import { CONTROL_REFUSAL_PLAIN, CONTROL_UNCONFIRMED, CONTROL_WAITED, type ControlState } from "../control-client.ts";
import {
  createGateInterceptor,
  createInactivityWatchdog,
  createMcpBridgeInterceptor,
  runLivenessProbe,
  wireBridgeOutput,
} from "./mcp-bridge.ts";

/** a probe whose answers the test scripts one call at a time */
function scriptedProbe(answers: boolean[]) {
  const calls: Array<(alive: boolean) => void> = [];
  let handed = 0;
  return {
    calls,
    probe: () =>
      new Promise<boolean>((resolve) => {
        calls.push(resolve);
        const next = answers[handed];
        handed += 1;
        if (next !== undefined) resolve(next);
      }),
  };
}

describe("createInactivityWatchdog", () => {
  it("kills only after silence AND a failed probe, then never re-arms", async () => {
    vi.useFakeTimers();
    try {
      const onDead = vi.fn();
      const scripted = scriptedProbe([true, false]);
      createInactivityWatchdog({ inactivityMs: 1_000, probe: scripted.probe, onDead });

      // first silence window: the probe answers alive → no kill, re-armed
      await vi.advanceTimersByTimeAsync(1_000);
      expect(scripted.calls).toHaveLength(1);
      expect(onDead).not.toHaveBeenCalled();

      // second silence window: the probe fails → dead, exactly once
      await vi.advanceTimersByTimeAsync(1_000);
      expect(scripted.calls).toHaveLength(2);
      expect(onDead).toHaveBeenCalledTimes(1);

      // dead is terminal: no timer survives to fire again
      await vi.advanceTimersByTimeAsync(10_000);
      expect(onDead).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("treats traffic as proof of life, resetting the window and vetoing an in-flight probe", async () => {
    vi.useFakeTimers();
    try {
      const onDead = vi.fn();
      let probeResolvers: Array<(alive: boolean) => void> = [];
      const watchdog = createInactivityWatchdog({
        inactivityMs: 1_000,
        probe: () => new Promise<boolean>((resolve) => probeResolvers.push(resolve)),
        onDead,
      });

      // steady traffic keeps the probe from ever firing
      for (let i = 0; i < 5; i += 1) {
        await vi.advanceTimersByTimeAsync(900);
        watchdog.touch();
      }
      expect(probeResolvers).toHaveLength(0);

      // silence fires the probe — but a byte arriving WHILE it runs must
      // outrank even a failed answer (a slow screenshot finishing is life)
      await vi.advanceTimersByTimeAsync(1_000);
      expect(probeResolvers).toHaveLength(1);
      watchdog.touch();
      probeResolvers[0]!(false); // SAFETY: length asserted above
      await vi.advanceTimersByTimeAsync(0);
      expect(onDead).not.toHaveBeenCalled();

      // the veto re-armed the window; a stopped watchdog stays quiet
      watchdog.stop();
      probeResolvers = [];
      await vi.advanceTimersByTimeAsync(10_000);
      expect(probeResolvers).toHaveLength(0);
      expect(onDead).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads a rejected probe as not alive", async () => {
    vi.useFakeTimers();
    try {
      const onDead = vi.fn();
      createInactivityWatchdog({
        inactivityMs: 1_000,
        probe: () => Promise.reject(new Error("probe spawn failed")),
        onDead,
      });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(onDead).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("runLivenessProbe", () => {
  it("uses the bridge's explicit environment for its transport probe", async () => {
    await expect(runLivenessProbe({
      command: process.execPath,
      args: ["-e", "process.exit(process.env.SAGAX_TEST_BRIDGE_ENV === 'shared-ssh' ? 0 : 1)"],
    }, 1_000, { ...process.env, SAGAX_TEST_BRIDGE_ENV: "shared-ssh" })).resolves.toBe(true);
  });

  it("maps exit status to liveness and treats an unspawnable probe as dead", async () => {
    await expect(
      runLivenessProbe({ command: process.execPath, args: ["-e", "process.exit(0)"] }),
    ).resolves.toBe(true);
    await expect(
      runLivenessProbe({ command: process.execPath, args: ["-e", "process.exit(3)"] }),
    ).resolves.toBe(false);
    await expect(
      runLivenessProbe({ command: "/nonexistent/openmausbot-probe", args: [] }),
    ).resolves.toBe(false);
  });

  it("times out a probe that hangs instead of inheriting the hang", async () => {
    await expect(
      runLivenessProbe({ command: process.execPath, args: ["-e", "setInterval(() => {}, 1000)"] }, 300),
    ).resolves.toBe(false);
  });
});

// The gate tests bypass the bridge. Exercise its actual child stdout callback
// so a separate LF cannot be mistaken for a blank line before assembly.
describe("wireBridgeOutput", () => {
  it("rewrites complete replies and forwards only genuine blank lines unchanged", () => {
    const stdout = new PassThrough();
    const output: string[] = [];
    wireBridgeOutput(stdout, (line) => "reply:" + line, (text) => output.push(text));
    stdout.write('{"id":');
    stdout.write('1}');
    expect(output).toEqual([]);
    stdout.write('\n{"id":2}\n\n\r');
    stdout.end('\n');
    expect(output).toEqual(['reply:{"id":1}\n', 'reply:{"id":2}\n', "\n", "\r\n"]);
  });

  it("keeps a UTF-8 character split between child buffers", () => {
    const stdout = new PassThrough();
    const output: string[] = [];
    wireBridgeOutput(stdout, (line) => line, (text) => output.push(text));
    const bytes = Buffer.from('{"t":"é"}\n');
    stdout.write(bytes.subarray(0, 7));
    stdout.end(bytes.subarray(7));
    expect(output).toEqual([bytes.toString()]);
  });
});

describe("createGateInterceptor", () => {
  const frame = (method: string, id?: number) => JSON.stringify({ jsonrpc: "2.0", id, method, params: {} });
  const drain = () => new Promise((resolve) => setTimeout(resolve, 0));
  const free: ControlState = { held: false, helpOpen: false };
  const person: ControlState = { held: true, helpOpen: false, reason: "person" };

  function harness(check: () => Promise<ControlState>) {
    const forwarded: string[] = [];
    const refused: string[] = [];
    const intercept = createGateInterceptor({
      check,
      forward: (line) => forwarded.push(line),
      refuse: (line) => refused.push(line),
    });
    return { forwarded, refused, intercept };
  }
  const refusalText = (line: string) => JSON.parse(line).result.content[0].text as string;

  it("forwards everything untouched while nobody is driving", async () => {
    const { forwarded, refused, intercept } = harness(async () => free);
    for (const line of [frame("initialize", 1), frame("tools/list", 2), frame("tools/call", 3), "not json at all"]) {
      intercept(line);
    }
    await drain();
    expect(refused).toEqual([]);
    expect(forwarded).toHaveLength(4);
    // byte-for-byte: the transparent path must not re-serialize a frame
    expect(forwarded[3]).toBe("not json at all");
  });

  it("refuses only tools/call while the person is driving", async () => {
    const { forwarded, refused, intercept } = harness(async () => person);
    intercept(frame("tools/list", 1));
    intercept(frame("tools/call", 2));
    await drain();
    expect(forwarded).toEqual([frame("tools/list", 1)]);
    expect(refused).toHaveLength(1);
    const answer = JSON.parse(refused[0]!);
    expect(answer.id).toBe(2);
    expect(answer.result.isError).toBe(true);
    expect(answer.result.content[0].text).toBe(CONTROL_REFUSAL_PLAIN);
  });

  it("preserves protocol order even though the check is async", async () => {
    const order: string[] = [];
    let calls = 0;
    let releaseFirst!: (state: ControlState) => void;
    const first = new Promise<ControlState>((resolve) => (releaseFirst = resolve));
    let drained!: () => void;
    const allForwarded = new Promise<void>((resolve) => (drained = resolve));
    const intercept = createGateInterceptor({
      check: () => (calls++ === 0 ? first : Promise.resolve(free)),
      forward: (line) => {
        const parsed = JSON.parse(line);
        order.push(`fwd:${parsed.id ?? parsed.marker}`);
        if (parsed.marker === "drained") drained();
      },
      refuse: (line) => order.push(`ref:${JSON.parse(line).id}`),
    });
    intercept(frame("tools/call", 1));
    intercept(frame("tools/call", 2));
    intercept(JSON.stringify({ marker: "drained" }));
    expect(order).toEqual([]);
    releaseFirst(free);
    await allForwarded;
    expect(order).toEqual(["fwd:1", "fwd:2", "fwd:drained"]);
  });

  it("fails closed when the control check rejects, without blaming a person", async () => {
    const { forwarded, refused, intercept } = harness(async () => {
      throw new Error("harness went away");
    });
    intercept(frame("tools/call", 1));
    await drain();
    expect(refused).toHaveLength(1);
    expect(JSON.parse(refused[0]!).result.isError).toBe(true);
    expect(refusalText(refused[0]!)).toBe(CONTROL_UNCONFIRMED);
    expect(forwarded).toEqual([]);
  });

  it("words each hold by what the harness said: its reason, a person, or nothing it could confirm", async () => {
    const refused: string[] = [];
    let state: ControlState = { held: true, helpOpen: false, blockedReason: "Another thread is using this computer." };
    const check = vi.fn(async () => state);
    const intercept = createGateInterceptor({ check, forward: () => {}, refuse: (line) => refused.push(line) });
    await intercept(frame("tools/list", 1));
    expect(check).not.toHaveBeenCalled();
    await intercept(frame("tools/call", 2));
    expect(refusalText(refused[0]!)).toBe("Another thread is using this computer.");
    state = person;
    await intercept(frame("tools/call", 3));
    expect(refusalText(refused[1]!)).toBe(CONTROL_REFUSAL_PLAIN);
    // A held answer with no words is not a person's hold.
    state = { held: true, helpOpen: false };
    await intercept(frame("tools/call", 4));
    expect(refusalText(refused[2]!)).toBe(CONTROL_UNCONFIRMED);
  });

  // Codex gives one tool call 60 s. A call forwarded after a long wait could
  // still be acting when the engine gives up on it, and the model's retry
  // would act twice. The wait counts from the call reaching the bridge: a
  // parallel call queued behind another's held check has waited too.
  it("never forwards a call answered free late, whether the harness held its check or it queued behind another", async () => {
    vi.useFakeTimers();
    try {
      const checks: Array<(state: ControlState) => void> = [];
      const forwarded: string[] = [];
      const refused: string[] = [];
      const intercept = createGateInterceptor({
        check: () => new Promise<ControlState>((resolve) => checks.push(resolve)),
        forward: (line) => forwarded.push(line),
        refuse: (line) => refused.push(line),
        actWithinMs: 1_000,
      });
      const quick = intercept(frame("tools/call", 1));
      await vi.advanceTimersByTimeAsync(900);
      checks.shift()!(free);
      await quick;
      expect(forwarded).toEqual([frame("tools/call", 1)]);

      const held = intercept(frame("tools/call", 2));
      const queued = intercept(frame("tools/call", 3));
      await vi.advanceTimersByTimeAsync(1_500);
      checks.shift()!(free);
      await vi.advanceTimersByTimeAsync(0);
      // The queued call's own check answers free at once, 1.5 s after it arrived.
      expect(checks).toHaveLength(1);
      checks.shift()!(free);
      await Promise.all([held, queued]);
      expect(forwarded).toEqual([frame("tools/call", 1)]);
      expect(refused.map((line) => [JSON.parse(line).id, refusalText(line)])).toEqual([[2, CONTROL_WAITED], [3, CONTROL_WAITED]]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("createMcpBridgeInterceptor", () => {
  const frame = (method: string, id?: number) => JSON.stringify({ jsonrpc: "2.0", id, method, params: {} });
  const drain = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("answers ping locally and does not forward it", () => {
    const forwarded: string[] = [];
    const answered: string[] = [];
    const intercept = createMcpBridgeInterceptor({
      answer: (line) => answered.push(line),
      forward: (line) => forwarded.push(line),
    });
    intercept(frame("ping", 1));
    expect(answered).toEqual(['{"jsonrpc":"2.0","id":1,"result":{}}']);
    expect(forwarded).toEqual([]);
  });

  it("treats a ping notification as a silent swallow", () => {
    const forwarded: string[] = [];
    const answered: string[] = [];
    const intercept = createMcpBridgeInterceptor({
      answer: (line) => answered.push(line),
      forward: (line) => forwarded.push(line),
    });
    intercept(JSON.stringify({ jsonrpc: "2.0", method: "ping", params: {} }));
    expect(answered).toEqual([]);
    expect(forwarded).toEqual([]);
  });

  it("forwards non-ping frames untouched", () => {
    const forwarded: string[] = [];
    const answered: string[] = [];
    const intercept = createMcpBridgeInterceptor({
      answer: (line) => answered.push(line),
      forward: (line) => forwarded.push(line),
    });
    for (const line of [frame("initialize", 1), frame("tools/list", 2), "not json"]) {
      // A writer's byte count/backpressure result is not a gate promise.
      expect(intercept(line)).toBeUndefined();
    }
    expect(answered).toEqual([]);
    expect(forwarded).toEqual([frame("initialize", 1), frame("tools/list", 2), "not json"]);
  });

  it("answers ping even when a gate would refuse tools/call", async () => {
    const forwarded: string[] = [];
    const answered: string[] = [];
    const intercept = createMcpBridgeInterceptor({
      answer: (line) => answered.push(line),
      forward: (line) => forwarded.push(line),
      gate: { check: async () => ({ held: true, helpOpen: false, reason: "person" }) },
    });
    intercept(frame("ping", 1));
    intercept(frame("tools/call", 2));
    await drain();
    expect(forwarded).toEqual([]);
    expect(answered).toHaveLength(2);
    expect(JSON.parse(answered[0]!)).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
    expect(JSON.parse(answered[1]!).result.isError).toBe(true);
    expect(JSON.parse(answered[1]!).result.content[0].text).toBe(CONTROL_REFUSAL_PLAIN);
  });

  it("forwards other frames through the gate", async () => {
    const forwarded: string[] = [];
    const answered: string[] = [];
    const intercept = createMcpBridgeInterceptor({
      answer: (line) => answered.push(line),
      forward: (line) => forwarded.push(line),
      gate: { check: async () => ({ held: true, helpOpen: false, reason: "person" }) },
    });
    intercept(frame("tools/list", 1));
    await drain();
    expect(answered).toEqual([]);
    expect(forwarded).toEqual([frame("tools/list", 1)]);
  });
});
