// D-20261207-039, -042, -043: an account an administrator named for a bot's
// routines pays those routines before its owner's own subscription; when it
// cannot serve, the routine waits and never runs on the owner's account.
// Nothing changes for a bot that is not named, another provider's engine,
// or a person's chat turn.
import { describe, expect, it } from "vitest";

import type { TurnSpeaker } from "./engine-access.ts";
import { materializeEngineAccess, resolveEngineAccess, resolveGovernedEngineAccess, subscriptionDriver, type EngineCredentialInput, type MaterializeDeps } from "./engine-credentials.ts";
import type { OrgBotAccountGrant } from "../org/org-bot-accounts.ts";
import { ORG_BOT_ACCOUNT_DRIVERS, orgBotAccountDriver } from "../../shared/org-bot-account.ts";
import { accountConnectorsForTurn } from "../harness-connectors.ts";

const ADA = "pr_00000000-0000-4000-8000-00000000000a";
const ERIN = "pr_00000000-0000-4000-8000-00000000000e";
const BOB = "pr_00000000-0000-4000-8000-00000000000b";

const CLAUDE = { instanceId: "claude", driver: "claudeAgent", installed: true };
const CLAUDE_ADDED = { instanceId: "claude-11111111-2222-4333-8444-555555555555", driver: "claudeAgent", installed: true, accountOwner: ADA };
const CODEX = { instanceId: "codex", driver: "codex", installed: true };
const CLAUDE_API = { instanceId: "claude-api", driver: "claudeAgent", installed: true, keyOnly: true };
const routine: TurnSpeaker = { origin: "owner-routine" };
const adaSpeaks: TurnSpeaker = { origin: "person", principalId: ADA };
const bobSpeaks: TurnSpeaker = { origin: "person", principalId: BOB };

/** Erin, an administrator, named her added Claude sign-in for Nimbus, Ada's bot. */
const GRANT: OrgBotAccountGrant = { accountId: "oba_acme-claude", driver: "claudeAgent", holderPrincipalId: ERIN, instanceId: "claude-99999999-8888-4777-8666-555555555555" };

type Facts = { signedIn?: string[]; expired?: string[]; keys?: string[]; disabled?: string[] };

/** signedIn / expired: "<pid>/<driver>/<instance>"; keys: "<sub>/<provider>". */
function input(patch: Partial<EngineCredentialInput> & Facts = {}): EngineCredentialInput {
  const { signedIn = [], expired = [], keys = [], disabled = [], ...rest } = patch;
  const at = (principalId: string, driver: string, instanceId: string) => `${principalId}/${driver}/${instanceId}`;
  return {
    identity: "perspicax",
    speaker: routine,
    owner: { principalId: ADA, sub: "SUB-ADA" },
    instance: CLAUDE,
    person: (principalId) => principalId === ERIN ? { sub: "SUB-ERIN", ...(disabled.includes(ERIN) ? { disabled: true } : {}) } : principalId === BOB ? { sub: "SUB-BOB" } : undefined,
    subscriptionSignedIn: (principalId, driver, instanceId) => signedIn.includes(at(principalId, driver, instanceId)),
    subscriptionExpired: (principalId, driver, instanceId) => expired.includes(at(principalId, driver, instanceId)),
    hasKey: (sub, provider) => keys.includes(`${sub}/${provider}`),
    keyBacked: false,
    orgBotAccounts: { grants: [GRANT], homeDriver: "claudeAgent" },
    ...rest,
  };
}

/** Ada is signed in to her own Claude and Codex, and keeps an Anthropic key. */
const ADA_OWN = [`${ADA}/claudeAgent/claude`, `${ADA}/codex/codex`, `${ADA}/claudeAgent/${CLAUDE_ADDED.instanceId}`];
const ERIN_ACCOUNT = `${ERIN}/claudeAgent/${GRANT.instanceId}`;

describe("an organization account named for a bot's routines (D-20261207-039)", () => {
  it("pays the named bot's routine before its owner's own subscription", () => {
    const plan = resolveEngineAccess(input({ signedIn: [...ADA_OWN, ERIN_ACCOUNT], keys: ["SUB-ADA/anthropic"] }));
    expect(plan).toEqual({ ok: true, via: "org-account", payer: "organization", routine: true, orgBotAccount: GRANT.accountId });
  });

  it("serves the routine on any account engine of the owner's of that provider, never the owner's sign-in", () => {
    const plan = resolveEngineAccess(input({ instance: CLAUDE_ADDED, signedIn: [...ADA_OWN, ERIN_ACCOUNT] }));
    expect(plan).toMatchObject({ ok: true, via: "org-account", orgBotAccount: GRANT.accountId });
  });

  it("runs the turn from the holder's sign-in folder, as a subscription for the engine, named after the account", async () => {
    const deps: MaterializeDeps = {
      dataDir: "/data",
      resolveKey: async () => ({ ok: false, error: "no_key" }),
      invalidate: () => undefined,
      loginDir: (principalId, driver, instanceId) => `/data/principals/${principalId}/${driver}/${instanceId}`,
    };
    const ready = input({ signedIn: [...ADA_OWN, ERIN_ACCOUNT] });
    const outcome = await materializeEngineAccess(ready, resolveEngineAccess(ready), deps);
    expect(outcome).toMatchObject({
      ok: true,
      plan: { via: "org-account", orgBotAccount: GRANT.accountId },
      access: { via: "subscription", identity: `org-account:${GRANT.accountId}`, claudeConfigDir: `/data/principals/${ERIN}/claudeAgent/${GRANT.instanceId}` },
    });
    // Codex reads CODEX_HOME, the device sign-ins their engine home
    const codexGrant = { ...GRANT, driver: "codex" };
    const codex = input({ instance: CODEX, orgBotAccounts: { grants: [codexGrant], homeDriver: "codex" }, signedIn: [`${ERIN}/codex/${GRANT.instanceId}`] });
    expect(await materializeEngineAccess(codex, resolveEngineAccess(codex), deps)).toMatchObject({ ok: true, access: { via: "subscription", codexHome: `/data/principals/${ERIN}/codex/${GRANT.instanceId}` } });
  });

  it("waits when the account is signed out, expired or its holder disabled: never the owner's subscription or key (D-20261207-043)", () => {
    const waits = { ok: false, reason: "no_access", cause: "org_account_waiting", payer: "owner", payerPrincipalId: ADA, routine: true, orgBotAccount: GRANT.accountId };
    expect(resolveEngineAccess(input({ signedIn: ADA_OWN, keys: ["SUB-ADA/anthropic"], keyBacked: true }))).toEqual(waits);
    expect(resolveEngineAccess(input({ signedIn: [...ADA_OWN, ERIN_ACCOUNT], expired: [ERIN_ACCOUNT], keys: ["SUB-ADA/anthropic"] }))).toEqual(waits);
    expect(resolveEngineAccess(input({ signedIn: [...ADA_OWN, ERIN_ACCOUNT], disabled: [ERIN], keys: ["SUB-ADA/anthropic"] }))).toEqual(waits);
  });

  it("waits on any other engine of a named bot's routine (a backup, Auto's pick): the owner's other accounts never pay it", () => {
    // Nimbus runs on Claude; at the account's limit the failover would try Codex
    expect(resolveEngineAccess(input({ instance: CODEX, signedIn: [...ADA_OWN, ERIN_ACCOUNT], keys: ["SUB-ADA/openai"] }))).toMatchObject({ ok: false, cause: "org_account_waiting" });
    // a key-only engine of the same tool cannot run on a sign-in
    expect(resolveEngineAccess(input({ instance: CLAUDE_API, signedIn: [...ADA_OWN, ERIN_ACCOUNT], keys: ["SUB-ADA/anthropic"] }))).toMatchObject({ ok: false, cause: "org_account_waiting" });
  });

  it("the same rule holds under a credential policy", () => {
    const policy = { aspect: "chat" as const, personalKeysEnabled: true };
    expect(resolveGovernedEngineAccess(input({ signedIn: [...ADA_OWN, ERIN_ACCOUNT], policy })).plan).toMatchObject({ ok: true, via: "org-account", orgBotAccount: GRANT.accountId });
    expect(resolveGovernedEngineAccess(input({ signedIn: ADA_OWN, keys: ["SUB-ADA/anthropic"], policy })).plan).toMatchObject({ ok: false, cause: "org_account_waiting" });
  });

  it("changes nothing for a bot that is not named", () => {
    expect(resolveEngineAccess(input({ orgBotAccounts: undefined, signedIn: [...ADA_OWN, ERIN_ACCOUNT] }))).toEqual({ ok: true, via: "subscription", payer: "owner", payerPrincipalId: ADA, routine: true });
    expect(resolveEngineAccess(input({ orgBotAccounts: { grants: [], homeDriver: "claudeAgent" }, signedIn: ADA_OWN }))).toEqual({ ok: true, via: "subscription", payer: "owner", payerPrincipalId: ADA, routine: true });
  });

  it("changes nothing for a bot whose own engine is another provider than the account's", () => {
    const onCodex = input({ instance: CODEX, orgBotAccounts: { grants: [GRANT], homeDriver: "codex" }, signedIn: [...ADA_OWN, ERIN_ACCOUNT] });
    expect(resolveEngineAccess(onCodex)).toEqual({ ok: true, via: "subscription", payer: "owner", payerPrincipalId: ADA, routine: true });
  });

  it("changes nothing for a person's chat turn with the named bot: today's who pays (D-20261207-042)", () => {
    expect(resolveEngineAccess(input({ speaker: adaSpeaks, signedIn: [...ADA_OWN, ERIN_ACCOUNT] }))).toEqual({ ok: true, via: "subscription", payer: "owner", payerPrincipalId: ADA });
    expect(resolveEngineAccess(input({ speaker: bobSpeaks, signedIn: [ERIN_ACCOUNT], keys: ["SUB-BOB/anthropic"] }))).toEqual({ ok: true, via: "speaker-key", payer: "speaker", payerPrincipalId: BOB, provider: "anthropic" });
    // and a person with nothing of their own is never served by the account
    expect(resolveEngineAccess(input({ speaker: bobSpeaks, signedIn: [ERIN_ACCOUNT] }))).toMatchObject({ ok: false, cause: "no_credentials" });
  });

  it("a hop that does not carry the routine's account keeps today's payer, and another person's added account stays theirs", () => {
    const hop: TurnSpeaker = { origin: "peer", fromBotId: "bot_other", routine: true, routinePayer: BOB };
    expect(resolveEngineAccess(input({ speaker: hop, signedIn: [ERIN_ACCOUNT, `${BOB}/claudeAgent/claude`] }))).toEqual({ ok: true, via: "subscription", payer: "speaker", payerPrincipalId: BOB, routine: true });
    const erinsOwnAccount = { ...CLAUDE_ADDED, accountOwner: ERIN };
    expect(resolveEngineAccess(input({ instance: erinsOwnAccount, signedIn: [ERIN_ACCOUNT] }))).toMatchObject({ ok: false, cause: "no_credentials" });
  });

  it("pays a hop the routine started from the account the routine carries, not the teammate's own (D-20261207-053)", async () => {
    const carried = { grants: [GRANT], homeDriver: "claudeAgent" };
    const hop: TurnSpeaker = { origin: "peer", fromBotId: "bot_nimbus", routine: true, routinePayer: BOB, routineOrgAccounts: carried };
    const callee = { grants: [{ ...GRANT, accountId: "oba_callee", holderPrincipalId: BOB, instanceId: "claude" }], homeDriver: "claudeAgent" };
    const served = input({ speaker: hop, orgBotAccounts: callee, signedIn: [ERIN_ACCOUNT, `${BOB}/claudeAgent/claude`] });
    expect(resolveEngineAccess(served)).toEqual({ ok: true, via: "org-account", payer: "organization", routine: true, orgBotAccount: GRANT.accountId });
    const deps: MaterializeDeps = {
      dataDir: "/data",
      resolveKey: async () => ({ ok: false, error: "no_key" }),
      invalidate: () => undefined,
      loginDir: (principalId, driver, instanceId) => `/data/principals/${principalId}/${driver}/${instanceId}`,
    };
    expect(await materializeEngineAccess(served, resolveEngineAccess(served), deps)).toMatchObject({
      ok: true,
      access: { claudeConfigDir: `/data/principals/${ERIN}/claudeAgent/${GRANT.instanceId}` },
    });
    // the teammate's engine is another provider: the hop waits, and Bob's sign-in is not used
    const other = input({ speaker: hop, instance: CODEX, orgBotAccounts: undefined, signedIn: [`${BOB}/codex/codex`, ERIN_ACCOUNT] });
    expect(resolveEngineAccess(other)).toMatchObject({ ok: false, cause: "org_account_waiting", payer: "speaker", payerPrincipalId: BOB, orgBotAccount: GRANT.accountId });
  });

  it("is never read on a server without an organization", () => {
    expect(resolveEngineAccess(input({ identity: "solo", signedIn: [ERIN_ACCOUNT] }))).toEqual({ ok: true, via: "server", payer: "organization" });
  });

  it("names exactly the engines a person signs in to with their own subscription (one list, M-20261130-015)", () => {
    for (const driver of [...ORG_BOT_ACCOUNT_DRIVERS, "grok", "geminiAgent", "piAgent", "opencodeGo", "cursorAgent", "openai-compat", "droidAgent"]) {
      expect(orgBotAccountDriver(driver), driver).toBe(subscriptionDriver(driver));
    }
  });

  it("never mounts the holder's own account connectors for the named bot's routine", () => {
    // what the turn's access says (a sign-in folder, with no payer of its own)
    expect(accountConnectorsForTurn({
      identity: "perspicax", restrictedByPolicy: false, driver: "claudeAgent", instanceId: "claude",
      via: "subscription", payerPrincipalId: "", speaker: routine, ownerPrincipalId: ADA, localPrincipalId: "",
    })).toBe("foreign");
  });
});
