import { describe, expect, it } from "vitest";

import { composerReportsSignIn, sendBlockFor, type SendStateInput } from "./send-state.ts";

const base: SendStateInput = { auto: false, engine: { instanceId: "claude", name: "Claude" }, accessRefused: false, ownerComputerOffline: null, local: "unknown" };

describe("sendBlockFor", () => {
  it("blocks an engine that is not connected for this person, with the connect action", () => {
    expect(sendBlockFor({ ...base, accessRefused: true })).toMatchObject({
      reason: "engine_not_connected", name: "Claude", action: { kind: "connect", instanceId: "claude", engine: "Claude" },
    });
  });

  it("blocks a computer or a local server that is down, with a retry", () => {
    expect(sendBlockFor({ ...base, local: "computer_offline" })).toMatchObject({ reason: "computer_offline", action: { kind: "retry" } });
    expect(sendBlockFor({ ...base, local: "server_offline" })).toMatchObject({ reason: "local_server_offline", action: { kind: "retry" } });
    expect(sendBlockFor({ ...base, ownerComputerOffline: { ownerName: "Ada" } })).toMatchObject({ reason: "owner_computer_offline", name: "Ada" });
    expect(sendBlockFor({ ...base, ownerComputerOffline: { ownerName: "" } })?.message).toMatch(/^The bot owner's computer/);
  });

  it("never blocks on doubt: Auto, an unknown engine, a local model that is fine or unknown", () => {
    expect(sendBlockFor({ ...base, auto: true, accessRefused: true })).toBeNull();
    expect(sendBlockFor({ ...base, engine: null, local: "computer_offline" })).toBeNull();
    expect(sendBlockFor({ ...base, local: "ok" })).toBeNull();
    expect(sendBlockFor(base)).toBeNull();
  });

  it("says no usage limit and no sign-in in any line", () => {
    for (const input of [{ ...base, accessRefused: true }, { ...base, local: "computer_offline" as const }, { ...base, local: "server_offline" as const }]) {
      expect(sendBlockFor(input)!.message).not.toMatch(/limit|resets?|sign in/i);
    }
  });
});

describe("sendBlockFor: pre-send refusals (#2013)", () => {
  it("words a configuration conflict as advisory, with the Fix when Sagax can repair it", () => {
    const block = sendBlockFor({ ...base, refused: { kind: "config_conflict", cause: "outside the selected configuration", fix: "codex_native_mcp" } });
    expect(block).toMatchObject({ reason: "engine_refused", advisory: true, action: { kind: "fix", fix: "codex_native_mcp" }, refusal: { kind: "config_conflict" } });
    expect(block!.message).toMatch(/Nothing was sent/);
  });

  it("offers a resend for an engine that was not ready, and a sign-in for an expired one", () => {
    expect(sendBlockFor({ ...base, refused: { kind: "engine_not_ready", cause: "x" } })).toMatchObject({ reason: "engine_refused", advisory: true, action: { kind: "resend" } });
    expect(sendBlockFor({ ...base, refused: { kind: "signed_out", cause: "x" } })).toMatchObject({ reason: "engine_signed_out", advisory: true, action: { kind: "connect", instanceId: "claude" } });
  });

  it("lets a certain block win over a refusal", () => {
    expect(sendBlockFor({ ...base, accessRefused: true, refused: { kind: "engine_not_ready", cause: "x" } })?.reason).toBe("engine_not_connected");
    expect(sendBlockFor({ ...base, local: "computer_offline", refused: { kind: "engine_not_ready", cause: "x" } })?.reason).toBe("computer_offline");
  });
});

// The never-silent rule may only leave a refused sign-in to the composer when
// the composer can really say it (server/turns/silent-turn.ts, M-20261129-059).
describe("composerReportsSignIn (#2013, M-20261129-059)", () => {
  it("says it only where sendStateFor would answer something", () => {
    const refused = { auto: false, engineEnabled: true, refusalHeld: true };
    expect(composerReportsSignIn(refused)).toBe(true);
    // Auto picks its model per turn, and sendStateFor answers nothing for it: a
    // bot on Auto with a signed-out engine and no backup has no composer line,
    // so its turn writes its own in the conversation.
    expect(composerReportsSignIn({ ...refused, auto: true })).toBe(false);
    // an engine that is off has nothing to report either
    expect(composerReportsSignIn({ ...refused, engineEnabled: false })).toBe(false);
    // and once the refusal no longer stands for this conversation, the line is gone
    expect(composerReportsSignIn({ ...refused, refusalHeld: false })).toBe(false);
  });
});
