import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createReachMeHost, type ReachMeHostDeps } from "./host.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function makeHost(overrides: Partial<ReachMeHostDeps> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "reach-me-host-"));
  dirs.push(dir);
  const ownerCallLookup: ReachMeHostDeps["ownerCallLookup"] = {};
  const deps: ReachMeHostDeps = {
    identity: { kind: "solo" } as never,
    store: { bots: [], messagesFor: () => [], bot: () => undefined, appendMessage: () => ({ id: "m1" }) } as never,
    localPrincipalId: () => "pr_22222222-2222-4222-8222-222222222222",
    dataDir: dir,
    vaultKeySource: () => ({ kind: "unavailable" }) as never,
    botForApproval: () => undefined,
    cardAnswererId: () => "pr_22222222-2222-4222-8222-222222222222",
    reachMePerson: (person) => person,
    groupVisible: () => true,
    groupPostAllowed: () => true,
    effectiveBotOwner: () => "",
    conversationOrStart: () => "t1",
    startTurn: () => Promise.resolve(undefined),
    grokBridgeAllowed: () => true,
    reachMeLanguage: () => "en",
    reachMeVoice: () => Promise.resolve({ ok: true, value: null }),
    reachMeCard: () => null,
    reachMeRespond: () => Promise.resolve({ status: 200, body: {} }),
    reachMeAudit: () => {},
    ownerCallLookup,
    perspicaxMcp: () => null,
    routines: () => null,
    principals: { byId: () => undefined } as never,
    pushHub: { submit: () => {} } as never,
    signalGate: { attention: () => null } as never,
    signalLedger: {} as never,
    webhookIngress: () => null,
    webhookPublicUrl: "",
    ...overrides,
  };
  return { host: createReachMeHost(deps), deps, dir };
}

describe("createReachMeHost", () => {
  it("builds the stores and the service in the server's data dir", () => {
    const { host } = makeHost();
    expect(host.reachMeSettings).toBeTruthy();
    expect(host.reachMeCodes).toBeTruthy();
    expect(host.reachMeSecrets).toBeTruthy();
    expect(host.reachMeService).toBeTruthy();
    expect(host.grokBridgeStore).toBeTruthy();
    expect(host.grokBridgeService).toBeTruthy();
    expect(host.reachMeAnswerer).toBeInstanceOf(Function);
  });

  it("fills the phone_call_owner lookup from the person's saved number (#2194)", () => {
    const { host, deps } = makeHost();
    expect(deps.ownerCallLookup.smsNumber).toBeInstanceOf(Function);
    expect(host.reachMeSettings.effective("pr_11111111-1111-4111-8111-111111111111", "b1").smsNumber).toBeFalsy();
    host.reachMeSettings.set("pr_11111111-1111-4111-8111-111111111111", "b1", { ...host.reachMeSettings.effective("pr_11111111-1111-4111-8111-111111111111", "b1"), smsNumber: "+1555" });
    expect(deps.ownerCallLookup.smsNumber?.("pr_11111111-1111-4111-8111-111111111111", "b1")).toBe("+1555");
  });

  it("names the answerer of an open card as the person", () => {
    const { host, deps } = makeHost({
      store: {
        bots: [],
        messagesFor: () => [{ card: { requestId: "r1" } }],
        bot: () => undefined,
        appendMessage: () => ({ id: "m1" }),
      } as never,
      botForApproval: () => ({ id: "b1" }) as never,
    });
    expect(host.reachMeAnswerer("t1", "r1")).toBe("pr_22222222-2222-4222-8222-222222222222");
    expect(deps.ownerCallLookup).toBeTruthy();
  });
});
