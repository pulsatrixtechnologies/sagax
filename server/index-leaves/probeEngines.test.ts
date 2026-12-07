// The check of every engine's CLI (probeEngines) starts its checks one after
// the other with the event loop given back in between, so the server's main
// thread is never held for the length of twenty process starts at once, and
// the checks still run side by side.
import { expect, it } from "vitest";

import { createProbeEngines } from "./probeEngines.ts";

it("starts the engines' checks one after the other, the loop running in between, and reads them side by side", async () => {
  let loopTurn = 0;
  let counting = true;
  const count = () => {
    loopTurn += 1;
    if (counting) setImmediate(count);
  };
  setImmediate(count);
  const startedOn: number[] = [];
  let running = 0;
  let together = 0;
  const engine = (instanceId: string) => ({
    instanceId,
    shadow: { driverKind: "fixture" },
    live: {
      instanceId,
      driverKind: "fixture",
      snapshot: async () => {
        startedOn.push(loopTurn);
        running += 1;
        together = Math.max(together, running);
        // a CLI's answer takes longer than the starts are spread over
        await new Promise((resolve) => setTimeout(resolve, 200));
        running -= 1;
        return { state: "available", authenticated: true, version: "1.0.0" };
      },
    },
  });
  const ids = ["one", "two", "three", "four", "five", "six"];
  const host: Record<string, any> = {
    registry: { entries: () => ids.map(engine) },
    selfCheckedEngine: () => undefined,
    ENGINE_PROBE_TIMEOUT_MS: 5_000,
    CLI_MISSING: /not found/i,
    engineProbes: new Map(),
    engineProbeFlight: null,
  };
  try {
    await createProbeEngines(() => host)();
  } finally {
    counting = false;
  }
  // no two checks were started in the same turn of the loop
  expect(new Set(startedOn).size).toBe(ids.length);
  // and none waited for another to finish
  expect(together).toBe(ids.length);
  expect([...host.engineProbes.keys()]).toEqual(ids);
  for (const probe of host.engineProbes.values()) expect(probe).toMatchObject({ installed: true, ready: true, version: "1.0.0" });
});

it("a check that fails fails the read, as before", async () => {
  const host: Record<string, any> = {
    registry: { entries: () => [
      { instanceId: "one", shadow: { driverKind: "fixture" }, live: { instanceId: "one", driverKind: "fixture", snapshot: async () => ({ state: "available" }) } },
      { instanceId: "two", shadow: { driverKind: "fixture" }, live: { instanceId: "two", driverKind: "fixture", snapshot: async () => ({ state: "available" }) } },
    ] },
    selfCheckedEngine: (instanceId: string) => { if (instanceId === "one") throw new Error("self-check unreadable"); },
    ENGINE_PROBE_TIMEOUT_MS: 5_000,
    CLI_MISSING: /not found/i,
    engineProbes: new Map(),
    engineProbeFlight: null,
  };
  await expect(createProbeEngines(() => host)()).rejects.toThrow("self-check unreadable");
  expect(host.engineProbeFlight).toBeNull();
});
