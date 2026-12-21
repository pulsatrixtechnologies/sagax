import { describe, expect, it } from "vitest";
import { clearInsightsTokens, launchInsightsToken, sessionTokenFor, tokenForInsightsAuth } from "./session-tokens.ts";

describe("the session token is random, in memory only (P2)", () => {
  it("gives every session its own random token, stable within the session", () => {
    clearInsightsTokens();
    const a = sessionTokenFor("session-a");
    const b = sessionTokenFor("session-b");
    expect(a).not.toBe(b);
    expect(sessionTokenFor("session-a")).toBe(a);
    expect(a).toMatch(/^[\w-]{22}$/);
  });

  it("draws new tokens after a restart, so nothing is linkable across one", () => {
    clearInsightsTokens();
    const before = sessionTokenFor("session-a");
    clearInsightsTokens();
    expect(sessionTokenFor("session-a")).not.toBe(before);
  });

  it("keeps the per-launch token for the server-side moments, distinct from sessions", () => {
    clearInsightsTokens();
    const launch = launchInsightsToken();
    expect(launchInsightsToken()).toBe(launch);
    expect(launch).not.toBe(sessionTokenFor("session-a"));
  });

  it("reads the token from a session auth and falls back to the launch one", () => {
    clearInsightsTokens();
    expect(tokenForInsightsAuth({ kind: "session", session: { id: "s1" } })).toBe(sessionTokenFor("s1"));
    expect(tokenForInsightsAuth({ kind: "loopback" })).toBe(launchInsightsToken());
    expect(tokenForInsightsAuth(null)).toBe(launchInsightsToken());
    expect(tokenForInsightsAuth({ kind: "session" })).toBe(launchInsightsToken());
  });
});