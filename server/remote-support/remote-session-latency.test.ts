import { describe, expect, it } from "vitest";

import { parsePingPongs } from "./remote-session-latency.ts";

describe("parsePingPongs", () => {
  it("reads a direct pong as direct with its round trip", () => {
    expect(parsePingPongs("pong in 1.2ms via 203.0.113.7:41641\n")).toEqual({ path: "direct", ms: 1.2 });
  });

  it("reads a DERP pong as relay and keeps nothing of the relay's name", () => {
    const parsed = parsePingPongs("pong in 42.1ms via DERP(sfo)");
    expect(parsed).toEqual({ path: "relay", ms: 42.1 });
    expect(JSON.stringify(parsed)).not.toContain("sfo");
  });

  it("takes the first pong and ignores later lines", () => {
    expect(parsePingPongs("pong in 9ms via 203.0.113.7:41641\npong in 3ms via DERP(mtl)\n")).toEqual({ path: "direct", ms: 9 });
  });

  it("finds the pong among other output", () => {
    expect(parsePingPongs("tailcat: key loaded\npong in 12ms via DERP(par)\n")).toEqual({ path: "relay", ms: 12 });
  });

  it("is not a measurement without a usable pong", () => {
    expect(parsePingPongs("")).toBeNull();
    expect(parsePingPongs("ping: no answer before the timeout\n")).toBeNull();
    expect(parsePingPongs("pong soon in 5ms via 1.2.3.4:1\n")).toBeNull();
  });
});