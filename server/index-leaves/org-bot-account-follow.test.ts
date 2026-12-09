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
    // A reset in the future, so the refusal never expires and the test does
    // not age out of its own moment (#6845).
    const resetsAt = Date.now() + 90 * 60_000;
    const reset = new Date(resetsAt);
    const pad = (n: number) => String(n).padStart(2, "0");
    const resetsLabel = `${reset.getUTCFullYear()}-${pad(reset.getUTCMonth() + 1)}-${pad(reset.getUTCDate())} ${pad(reset.getUTCHours())}:${pad(reset.getUTCMinutes())} UTC`;
    noteEngineRefusal({ engine, account: label, cause: "usage_limit", at: Date.now(), resetsAt });
    const bot = { id: "bot_nimbus", name: "Nimbus" };
    noteOrgBotAccountProbe(host, bot, { ok: true, orgBotAccount: account.id }, engine, label);
    noteOrgBotAccountProbe(host, bot, { ok: true, orgBotAccount: account.id }, engine, label);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0].body).toContain("usage limit");
    expect(notify.mock.calls[0]![0].body).toContain(resetsLabel);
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
    // A routine turn stores an owner-routine speaker before it hops. An empty
    // speaker is not that turn, and must not be enough to attach the grants.
    speakers.set("t-routine", { origin: "owner-routine", principalId: ADA });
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

  it("attaches nothing when an unauthorized routine reached an authorized bot that then calls on", () => {
    const dataDir = dir();
    saved(dataDir, "bot_nimbus");
    const speakers = new Map<string, unknown>();
    speakers.set("t-birch", { origin: "owner-routine", principalId: ADA });
    const host = {
      IDENTITY: { kind: "perspicax" },
      DATA_DIR: dataDir,
      turnSpeakerPrincipals: new Map([["t-birch", ADA], ["t-nimbus", ADA]]),
      turnRoutineLineage: new Set(["t-birch", "t-nimbus"]),
      turnRoutinePayers: new Map([["t-birch", ADA], ["t-nimbus", ADA]]),
      routineTriggerOf: () => "schedule",
      store: { bot: (id: string) => ({ id, modelSelection: { instanceId: "claude" } }) },
      routineOwnerAuthorizationFor: () => null,
      turnSpeakers: { get: (id: string) => speakers.get(id) },
      registry: { get: () => ({ driverKind: "claudeAgent" }) },
    };
    const speak = createPeerSpeaker(() => host);
    const reached = speak("bot_birch", "t-birch");
    expect(reached.routineOrgAccounts).toBeUndefined();
    speakers.set("t-nimbus", reached);
    expect(speak("bot_nimbus", "t-nimbus").routineOrgAccounts).toBeUndefined();
  });
});
