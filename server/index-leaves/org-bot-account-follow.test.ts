// D-20261207-043, D-20261207-053: the holder is told when the account cannot
// serve, a refused sign-in mid-turn is the holder's, and a hop carries the
// routine's accounts.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { clearEngineRefusal, noteEngineRefusal } from "../engines/engine-refusals.ts";
import { nameAccount, addBotToAccount } from "../org/org-bot-accounts.ts";
import { orgBotAccountStore } from "../org/org-bot-account-store.ts";
import { createPeerSpeaker } from "./peerSpeaker.ts";
import { createSubscriptionExpiredCard } from "./subscriptionExpiredCard.ts";
import { noteOrgBotAccountProbe, resumeOrgAccountHolds } from "./orgBotAccounts.ts";

const ERIN = "pr_00000000-0000-4000-8000-00000000000e";
const ADA = "pr_00000000-0000-4000-8000-00000000000a";
const ADDED = "claude-99999999-8888-4777-8666-555555555555";
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function dir(): string {
  const path = mkdtempSync(join(tmpdir(), "org-account-follow-"));
  dirs.push(path);
  return path;
}

function saved(dataDir: string, botId = "bot_nimbus") {
  const named = nameAccount([], { label: "Acme routines", driver: "claudeAgent", holderPrincipalId: ERIN, instanceId: ADDED, createdBy: ERIN, at: 1 });
  if (!named.ok) throw new Error(named.code);
  const added = addBotToAccount(named.accounts, named.account.id, botId);
  if (!added.ok) throw new Error(added.code);
  orgBotAccountStore(dataDir).save(added.accounts);
  return added.account;
}

describe("notices when an organization account cannot serve (D-20261207-043)", () => {
  it("tells the holder once about a limit, and every active admin when the holder is disabled", () => {
    const dataDir = dir();
    const account = saved(dataDir);
    const notify = vi.fn();
    const host = {
      DATA_DIR: dataDir,
      IDENTITY: { kind: "perspicax" },
      principals: {
        byId: (id: string) => id === ERIN ? { id, disabledAt: 1 } : { id },
        list: () => [{ id: ADA }, { id: ERIN, disabledAt: 1 }],
      },
      personIsOrgAdmin: (id: string) => id === ADA,
      notify,
      engineDisplayName: () => "Claude",
      driverDisplayName: () => "Claude",
      registry: { instances: () => [{ instanceId: "claude", driverKind: "claudeAgent" }] },
    };
    const engine = `claude-notice-${account.id}`;
    const label = JSON.stringify(["org-account", "organization", "primary"]);
    const resetsAt = Date.UTC(2026, 11, 8, 18);
    noteEngineRefusal({ engine, account: label, cause: "usage_limit", at: Date.now(), resetsAt });
    const bot = { id: "bot_nimbus", name: "Nimbus" };
    noteOrgBotAccountProbe(host, bot, { ok: true, orgBotAccount: account.id }, engine, label);
    noteOrgBotAccountProbe(host, bot, { ok: true, orgBotAccount: account.id }, engine, label);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0].body).toContain("usage limit");
    expect(notify.mock.calls[0]![0].body).toContain("2026-12-08 18:00 UTC");
    expect(notify.mock.calls[0]![0].audience).toEqual([ERIN]);
    clearEngineRefusal(engine, label);
    notify.mockClear();
    noteOrgBotAccountProbe(host, bot, { ok: false, orgBotAccount: account.id }, engine, label);
    noteOrgBotAccountProbe(host, bot, { ok: false, orgBotAccount: account.id }, engine, label);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0].body).toContain("name another account");
    expect(notify.mock.calls[0]![0].audience).toEqual([ADA]);
  });

  it("a sign-in refused mid-turn renews the holder's folder and asks the owner for nothing", () => {
    const dataDir = dir();
    const account = saved(dataDir);
    const refused = vi.fn(async () => false);
    const signInExpiredCard = vi.fn(() => ({ kind: "card" }));
    const card = createSubscriptionExpiredCard(() => ({
      DATA_DIR: dataDir,
      readinessFailureClass: () => ({ cause: "signed_out" }),
      signInRecheck: { refused },
      signInExpiredCard,
    }));
    expect(card({ id: "bot_nimbus", name: "Nimbus" }, { driverKind: "claudeAgent" }, { via: "org-account", orgBotAccount: account.id, payerPrincipalId: ADA }, "signed out")).toBeNull();
    expect(signInExpiredCard).not.toHaveBeenCalled();
    expect(refused).toHaveBeenCalledWith(ERIN, "claudeAgent", "primary", ADDED);
  });

  it("naming another sign-in asks the held runs of those bots to start again", () => {
    const resume = vi.fn();
    resumeOrgAccountHolds({ routines: { resumeEngineReconnectWaits: resume } }, [{ botIds: ["bot_nimbus"] }, { botIds: ["bot_nimbus", "bot_comet"] }]);
    expect(resume).toHaveBeenCalledWith(["bot_nimbus", "bot_comet"]);
  });
});

describe("a hop carries the routine's organization accounts (D-20261207-053)", () => {
  it("attaches the routine bot's accounts, copies them along a further hop, and attaches nothing to a chat hop", () => {
    const dataDir = dir();
    const account = saved(dataDir, "bot_nimbus");
    const speakers = new Map<string, unknown>();
    const host = {
      IDENTITY: { kind: "perspicax" },
      DATA_DIR: dataDir,
      turnSpeakerPrincipals: new Map([["t-routine", ADA], ["t-hop", ADA], ["t-chat", ADA]]),
      turnRoutineLineage: new Set(["t-routine", "t-hop"]),
      turnRoutinePayers: new Map([["t-routine", ADA], ["t-hop", ADA]]),
      routineTriggerOf: () => "schedule",
      store: { bot: (id: string) => ({ id, modelSelection: { instanceId: "claude" } }) },
      routineOwnerAuthorizationFor: () => null,
      turnSpeakers: { get: (id: string) => speakers.get(id) },
      registry: { get: () => ({ driverKind: "claudeAgent" }) },
    };
    const speak = createPeerSpeaker(() => host);
    const first = speak("bot_nimbus", "t-routine");
    expect(first.routineOrgAccounts.grants).toEqual([
      { accountId: account.id, driver: "claudeAgent", holderPrincipalId: ERIN, instanceId: ADDED },
    ]);
    expect(first.routineOrgAccounts.homeDriver).toBe("claudeAgent");
    speakers.set("t-hop", first);
    const next = speak("bot_comet", "t-hop");
    expect(next.routineOrgAccounts).toEqual(first.routineOrgAccounts);
    expect(speak("bot_nimbus", "t-chat").routineOrgAccounts).toBeUndefined();
  });
});
