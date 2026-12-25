import { describe, expect, it } from "vitest";

import { createInternalRoutesHost } from "./host.ts";

// The factory reads every singleton through deps (server/host/README rule 1).
// Everything is a callable no-op except the two route bags the array spreads,
// the store the progress route takes and the waiting writes their carriers register with, so the factory builds the way it
// builds at boot without a running server.
function makeRoutes(overrides: Record<string, unknown> = {}) {
  const deps = new Proxy({
    personSearchRoutes: { internal: [], person: () => undefined },
    personalRoutes: { openApi: {}, integrations: [] },
    store: { bot: () => undefined, botByThread: () => undefined, taskByThread: () => undefined },
    outbound: { internalRoutes: () => () => undefined },
    confinedWrites: { carries: () => undefined },
    ...overrides,
  }, {
    get(target, prop, receiver) {
      if (prop in target) return Reflect.get(target, prop, receiver);
      return () => undefined;
    },
  }) as unknown as Parameters<typeof createInternalRoutesHost>[0];
  return createInternalRoutesHost(deps);
}

describe("createInternalRoutesHost", () => {
  it("returns the internal route array, as it leaves index.ts", () => {
    const routes = makeRoutes();
    expect(Array.isArray(routes)).toBe(true);
    expect(routes.length).toBeGreaterThan(30);
    expect(routes.filter((route) => typeof route === "function").length).toBeGreaterThan(30);
  });

  it("spreads the two route bags where index.ts spread them", () => {
    const plain = makeRoutes().length;
    const withBags = makeRoutes({
      personSearchRoutes: { internal: [() => undefined, () => undefined], person: () => undefined },
      personalRoutes: { openApi: {}, integrations: [() => undefined] },
    }).length;
    expect(withBags).toBeGreaterThan(plain);
  });

  it("reads the late-bound singletons through their getters only", () => {
    // a getter that throws when read at build time proves the build is lazy
    let reads = 0;
    const routes = makeRoutes({
      routines: () => { reads += 1; return null; },
      perspicaxMcp: () => { reads += 1; return null; },
      perspicaxDirectory: () => { reads += 1; return null; },
    });
    expect(routes.length).toBeGreaterThan(30);
    expect(reads).toBe(0);
  });
});