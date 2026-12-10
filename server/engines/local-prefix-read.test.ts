// D-20261210-013: when a server on this network is asked to read the tool list, and when it never is.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { ProviderInstance } from "../contracts.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { ATTEMPTS, MAX_BOTS, conversationsToRead, createLocalPrefixRead, type LocalPrefixReadDeps } from "./local-prefix-read.ts";

type Outcome = "read" | "not-read" | "unwanted";
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

/** An engine instance as the registry lists it: only what the read looks at. */
function engine(instanceId: string, marks: { thisNetwork?: boolean; reads?: () => Outcome; issue?: () => boolean; enabled?: boolean } = {}): ProviderInstance {
  return {
    instanceId, driverKind: "fixture", displayName: instanceId, enabled: marks.enabled ?? true,
    ...(marks.thisNetwork ? { localModel: true as const } : {}),
    get models() { return { default: "m", options: [], ...(marks.issue?.() ? { issue: "unreachable" as const } : {}) }; },
    refreshModels: async () => undefined,
    adapter: { ...(marks.reads ? { prefixRead: async () => marks.reads!() } : {}) },
  } as unknown as ProviderInstance;
}

const bot = (id: string, instanceId: string, at: number, extra: Record<string, unknown> = {}) =>
  ({ id, modelSelection: { instanceId }, tasks: [{ threadId: `${id}-old`, createdAt: 1, updatedAt: at - 10 }, { threadId: `${id}-new`, createdAt: 2, updatedAt: at }], ...extra });

function harness(overrides: Partial<LocalPrefixReadDeps> & { version?: string; stateFile?: string } = {}) {
  const directory = overrides.stateFile ? undefined : mkdtempSync(join(tmpdir(), "fixture-prefix-read-state-"));
  if (directory) cleanups.push(() => removeTempDir(directory));
  const warms: string[] = [];
  const lines: string[] = [];
  let pauses = 0;
  let inFlight = 0;
  let mostAtOnce = 0;
  const deps: LocalPrefixReadDeps = {
    instances: () => [],
    bots: () => [],
    refusal: () => null,
    startTurn: async (botId, text, opts) => {
      expect(text).toBe("");
      expect(opts).toMatchObject({ warmOnly: true, primeCache: true });
      inFlight += 1;
      mostAtOnce = Math.max(mostAtOnce, inFlight);
      warms.push(`${botId}:${opts.threadId}`);
      await new Promise((resolve) => setImmediate(resolve));
      inFlight -= 1;
      opts.onWarmSettled(true);
    },
    busy: () => false,
    version: "1.0.0",
    stateFile: join(directory ?? "", "prefix-read.json"),
    onBattery: async () => false,
    pause: async () => { pauses += 1; },
    log: (line) => lines.push(line),
    ...overrides,
  };
  return { deps, warms, lines, pauses: () => pauses, mostAtOnce: () => mostAtOnce, read: createLocalPrefixRead(deps) };
}

describe("which conversations are read ahead", () => {
  it("takes each bot's most recent own conversation on that server, most recent bots first, a few at most", () => {
    const bots = [
      bot("a", "near", 100), bot("b", "near", 400), bot("c", "near", 300), bot("d", "near", 200), bot("e", "far", 900),
      bot("auto", "near", 950, { modelSelection: { instanceId: "near", auto: true } }),
      bot("hidden", "near", 960, { hidden: true }),
      { id: "routine", modelSelection: { instanceId: "near" }, tasks: [{ threadId: "run", createdAt: 1, updatedAt: 999, routineRunId: "r1" }] },
      // a conversation moved to another engine by hand counts for that engine
      { id: "moved", modelSelection: { instanceId: "near" }, tasks: [{ threadId: "moved-new", createdAt: 1, updatedAt: 990, modelSelection: { instanceId: "far" } }] },
    ];
    expect(MAX_BOTS).toBe(3);
    expect(conversationsToRead(bots, "near")).toEqual([
      { botId: "b", threadId: "b-new" }, { botId: "c", threadId: "c-new" }, { botId: "d", threadId: "d-new" },
    ]);
    expect(conversationsToRead(bots, "far").map((row) => row.botId)).toEqual(["moved", "e"]);
  });
});

describe("when the read is asked (D-20261210-013)", () => {
  it("asks only a server on this network that can read ahead, one conversation after the other, and never a hosted provider", async () => {
    const instances = [
      engine("near", { thisNetwork: true, reads: () => "read" }),
      // a hosted provider: no mark of this network, whatever else it offers
      engine("hosted", { reads: () => "read" }),
      // on this network, but an engine that cannot read ahead
      engine("near-other", { thisNetwork: true }),
      engine("off", { thisNetwork: true, reads: () => "read", enabled: false }),
    ];
    const bots = [bot("a", "near", 100), bot("b", "near", 200), bot("h", "hosted", 300), bot("o", "near-other", 400), bot("x", "off", 500)];
    const { read, warms, mostAtOnce, lines } = harness({ instances: () => instances, bots: () => bots });
    await read.run();
    expect(warms).toEqual(["b:b-new", "a:a-new"]);
    expect(mostAtOnce()).toBe(1);
    expect(lines).toEqual(["[prefix-read] near: read"]);
  });

  it("runs once per start, and again after the version changed", async () => {
    const instances = [engine("near", { thisNetwork: true, reads: () => "read" })];
    const first = harness({ instances: () => instances, bots: () => [bot("a", "near", 100)] });
    await first.read.run();
    await first.read.run();
    expect(first.warms).toEqual(["a:a-new"]);
    // The next start of the same version reads once more (the model server may have restarted too)...
    const restart = harness({ instances: () => instances, bots: () => [bot("a", "near", 100)], stateFile: first.deps.stateFile });
    await Promise.all([restart.read.run(), restart.read.run()]);
    await restart.read.run();
    expect(restart.warms).toEqual(["a:a-new"]);
    expect(restart.lines).toEqual(["[prefix-read] near: read"]);
    // ...and a start on another version says it follows an update.
    const updated = harness({ instances: () => instances, bots: () => [bot("a", "near", 100)], stateFile: first.deps.stateFile, version: "1.0.1" });
    await updated.read.run();
    await updated.read.run();
    expect(updated.warms).toEqual(["a:a-new"]);
    expect(updated.lines).toEqual(["[prefix-read] near: read, after an update"]);
  });

  it("waits while a turn runs, on battery or while the server does not answer, then leaves it alone", async () => {
    const instances = [engine("near", { thisNetwork: true, reads: () => "read" })];
    for (const held of [{ busy: () => true }, { onBattery: async () => true }] satisfies Array<Partial<LocalPrefixReadDeps>>) {
      const { read, warms, pauses, lines } = harness({ instances: () => instances, bots: () => [bot("a", "near", 100)], ...held });
      await read.run();
      expect(warms).toEqual([]);
      expect(pauses()).toBe(ATTEMPTS - 1);
      expect(lines).toEqual(["[prefix-read] near: left alone (busy, loading or on battery)"]);
    }
    // A server that does not answer at first, then does: read at the look where it answers.
    let looks = 0;
    const loading = [engine("near", { thisNetwork: true, reads: () => "read", issue: () => ++looks < 3 })];
    const later = harness({ instances: () => loading, bots: () => [bot("a", "near", 100)] });
    await later.read.run();
    expect(later.pauses()).toBe(2);
    expect(later.warms).toEqual(["a:a-new"]);
  });

  it("looks again when the server took the request and did not read, and stops for a server that keeps no prefix", async () => {
    const outcomes: Outcome[] = ["not-read", "read", "read"];
    const instances = [engine("near", { thisNetwork: true, reads: () => outcomes.shift() ?? "read" })];
    const retried = harness({ instances: () => instances, bots: () => [bot("a", "near", 100), bot("b", "near", 200)] });
    await retried.read.run();
    expect(retried.warms).toEqual(["b:b-new", "b:b-new", "a:a-new"]);
    expect(retried.pauses()).toBe(1);

    const none = harness({ instances: () => [engine("near", { thisNetwork: true, reads: () => "unwanted" })], bots: () => [bot("a", "near", 100), bot("b", "near", 200)] });
    await none.read.run();
    expect(none.warms).toEqual(["b:b-new"]);
    expect(none.pauses()).toBe(0);
    expect(none.lines).toEqual(["[prefix-read] near: keeps no prefix, not asked again"]);
  });

  it("skips a conversation a warm is refused for, and a failing warm stops nothing", async () => {
    const instances = [engine("near", { thisNetwork: true, reads: () => "read" })];
    const { read, warms } = harness({
      instances: () => instances, bots: () => [bot("a", "near", 100), bot("b", "near", 200), bot("c", "near", 300)],
      refusal: (botId) => (botId === "b" ? "confidential" : null),
      startTurn: async (botId) => { warms.push(botId); throw new Error("engine not ready"); },
    });
    await read.run();
    expect(warms).toEqual(["c", "a"]);
  });
});
