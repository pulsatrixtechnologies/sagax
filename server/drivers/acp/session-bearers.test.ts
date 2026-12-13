import { describe, expect, it } from "vitest";

import { agentsBearerOf, sessionBearers, type BearerServer } from "./session-bearers.ts";

const gateConfig = "ab".repeat(32);
const upstream = (token: string) => JSON.stringify({ env: { SAGAX_COMMS_TOKEN: token } });

describe("agentsBearerOf", () => {
  it("reads the app bearer from the agents server, including a gate, and ignores other keys", () => {
    expect(agentsBearerOf([{ name: "agents", env: { SAGAX_COMMS_TOKEN: "bearer-a" } }])).toBe("bearer-a");
    expect(agentsBearerOf([{
      name: "agents",
      env: [{ name: "SAGAX_COMMS_TOKEN", value: "bearer-a" }, { name: "TOKEN", value: "computer-a" }],
    }])).toBe("bearer-a");
    expect(agentsBearerOf([{ name: "agents", env: { SAGAX_GATE_UPSTREAM: upstream("bearer-b") } }])).toBe("bearer-b");
    expect(agentsBearerOf([{
      name: "agents",
      env: [{ name: "SAGAX_GATE_UPSTREAM", value: upstream("bearer-b") }],
    }])).toBe("bearer-b");
    expect(agentsBearerOf([{
      name: "agents",
      env: { [`SAGAX_GATE_CONFIG_${gateConfig}`]: JSON.stringify({ SAGAX_GATE_UPSTREAM: upstream("bearer-c") }) },
    }])).toBe("bearer-c");
    expect(agentsBearerOf([{ name: "agents", env: { TOKEN: "lent", SAGAX_COMMS_TOKEN_FILE: "/tmp/token" } }])).toBeNull();
    expect(agentsBearerOf([{ name: "computer", env: { SAGAX_COMMS_TOKEN: "bearer-a" } }])).toBeNull();
  });
});

describe("sessionBearers", () => {
  const servers = (token: string): BearerServer[] => [{ name: "agents", env: { SAGAX_COMMS_TOKEN: token } }];

  it("reports a change only for the session opened under another app bearer", () => {
    const held = sessionBearers(true);
    expect(held.changed("thread", "session-1", servers("bearer-b"))).toBe(false);
    held.opened("thread", "session-1", servers("bearer-a"));
    expect(held.changed("thread", "session-1", servers("bearer-b"))).toBe(true);
    expect(held.changed("thread", "session-1", servers("bearer-a"))).toBe(false);
    expect(held.changed("thread", "session-2", servers("bearer-b"))).toBe(false);
    expect(held.changed("other", "session-1", servers("bearer-b"))).toBe(false);
  });

  it("never reports a change when the engine does not ask for it", () => {
    const held = sessionBearers(false);
    held.opened("thread", "session-1", servers("bearer-a"));
    expect(held.changed("thread", "session-1", servers("bearer-b"))).toBe(false);
  });
});
