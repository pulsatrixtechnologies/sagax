// The organization's accounts for bots (D-20261207-039): the rule a turn
// reads and the record, pure, and the store on disk (ids only, never a token).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { addBotToAccount, botsPaidByHolder, cleanAccountLabel, forgetBots, grantsOfBot, nameAccount, orgBotAccountAccess, orgBotAccountStep, parseOrgBotAccounts, removeBotFromAccounts, type OrgBotAccount, type OrgBotAccountStepInput } from "./org-bot-accounts.ts";
import { OrgBotAccountStore, orgBotAccountStore, ORG_BOT_ACCOUNTS_FILE } from "./org-bot-account-store.ts";
import { isOwnerOnlyProtected } from "../owner-only-acl.ts";

const ADA = "pr_00000000-0000-4000-8000-00000000000a";
const ERIN = "pr_00000000-0000-4000-8000-00000000000e";
const ADDED = "claude-99999999-8888-4777-8666-555555555555";

const named = (fields: Partial<OrgBotAccount> = {}): OrgBotAccount => ({
  id: "oba_acme-claude", label: "Acme routines", driver: "claudeAgent", holderPrincipalId: ERIN, instanceId: ADDED,
  botIds: [], createdAt: 1, createdBy: ERIN, ...fields,
});

function stepInput(patch: Partial<OrgBotAccountStepInput> = {}): OrgBotAccountStepInput {
  return {
    identity: "perspicax",
    speaker: { origin: "owner-routine" },
    owner: { principalId: ADA },
    instance: { driver: "claudeAgent" },
    person: (id) => (id === ERIN ? {} : undefined),
    subscriptionSignedIn: (id, driver, instanceId) => id === ERIN && driver === "claudeAgent" && instanceId === ADDED,
    orgBotAccounts: { grants: grantsOfBot([named({ botIds: ["bot_nimbus"] })], "bot_nimbus"), homeDriver: "claudeAgent" },
    ...patch,
  };
}

describe("orgBotAccountStep: the one rule", () => {
  it("serves a named bot's own routine on its engine's account", () => {
    expect(orgBotAccountStep(stepInput())).toMatchObject({ kind: "serve", grant: { accountId: "oba_acme-claude", holderPrincipalId: ERIN, instanceId: ADDED } });
  });

  it("waits when the account cannot serve, or on another engine of a bot whose own engine has one", () => {
    expect(orgBotAccountStep(stepInput({ subscriptionSignedIn: () => false })).kind).toBe("wait");
    expect(orgBotAccountStep(stepInput({ subscriptionExpired: () => true })).kind).toBe("wait");
    expect(orgBotAccountStep(stepInput({ person: () => ({ disabled: true }) })).kind).toBe("wait");
    // an unknown holder (gone from the directory) serves nobody
    expect(orgBotAccountStep(stepInput({ person: () => undefined })).kind).toBe("wait");
    expect(orgBotAccountStep(stepInput({ instance: { driver: "codex" } })).kind).toBe("wait");
    expect(orgBotAccountStep(stepInput({ instance: { driver: "claudeAgent", keyOnly: true } })).kind).toBe("wait");
  });

  it("is not this turn's: a chat turn, a hop, a solo server, a bot named nowhere, a bot on another provider", () => {
    expect(orgBotAccountStep(stepInput({ speaker: { origin: "person" } })).kind).toBe("none");
    expect(orgBotAccountStep(stepInput({ speaker: { origin: "peer" } })).kind).toBe("none");
    expect(orgBotAccountStep(stepInput({ identity: "solo" })).kind).toBe("none");
    expect(orgBotAccountStep(stepInput({ orgBotAccounts: undefined })).kind).toBe("none");
    expect(orgBotAccountStep(stepInput({ orgBotAccounts: { grants: [], homeDriver: "claudeAgent" } })).kind).toBe("none");
    expect(orgBotAccountStep(stepInput({ instance: { driver: "codex" }, orgBotAccounts: { ...stepInput().orgBotAccounts!, homeDriver: "codex" } })).kind).toBe("none");
  });

  it("a hop the routine started follows the accounts it carries, and waits on another provider (D-20261207-053)", () => {
    const carried = { grants: grantsOfBot([named({ botIds: ["bot_nimbus"] })], "bot_nimbus"), homeDriver: "claudeAgent" };
    const hop = { origin: "peer", routine: true as const, routineOrgAccounts: carried };
    expect(orgBotAccountStep(stepInput({ speaker: hop })).kind).toBe("serve");
    // the callee's own accounts are not this hop's: the carried account wins
    const other = { grants: [{ accountId: "oba_other", driver: "claudeAgent", holderPrincipalId: ADA, instanceId: "claude" }], homeDriver: "claudeAgent" };
    expect(orgBotAccountStep(stepInput({ speaker: hop, orgBotAccounts: other }))).toMatchObject({ kind: "serve", grant: { accountId: "oba_acme-claude" } });
    expect(orgBotAccountStep(stepInput({ speaker: hop, instance: { driver: "codex" } })).kind).toBe("wait");
    // no home driver on the carried set: still a wait, never today's payer
    expect(orgBotAccountStep(stepInput({ speaker: { origin: "peer", routine: true, routineOrgAccounts: { grants: carried.grants } }, instance: { driver: "codex" } })).kind).toBe("wait");
    expect(orgBotAccountStep(stepInput({ speaker: { origin: "peer", routine: true } })).kind).toBe("none");
    expect(orgBotAccountStep(stepInput({ speaker: { origin: "peer", routineOrgAccounts: carried } })).kind).toBe("none");
  });

  it("the holder may be the bot's owner: their own state is read", () => {
    const own = stepInput({ owner: { principalId: ERIN }, person: () => undefined });
    expect(orgBotAccountStep(own).kind).toBe("serve");
    expect(orgBotAccountStep({ ...own, owner: { principalId: ERIN, disabled: true } }).kind).toBe("wait");
  });

  it("the engine reads the holder's own folder, named after the account", () => {
    const grant = grantsOfBot([named({ botIds: ["b"] })], "b")[0]!;
    expect(orgBotAccountAccess(grant, "claudeAgent", "/d/claude")).toEqual({ via: "subscription", identity: "org-account:oba_acme-claude", claudeConfigDir: "/d/claude" });
    expect(orgBotAccountAccess(grant, "codex", "/d/codex")).toEqual({ via: "subscription", identity: "org-account:oba_acme-claude", codexHome: "/d/codex" });
    expect(orgBotAccountAccess(grant, "kimiAgent", "/d/kimi")).toEqual({ via: "subscription", identity: "org-account:oba_acme-claude", engineHome: "/d/kimi" });
  });
});

describe("the record", () => {
  it("names one sign-in once; an unknown engine or holder is refused", () => {
    const first = nameAccount([], { label: "Acme routines", driver: "claudeAgent", holderPrincipalId: ERIN, instanceId: ADDED, createdBy: ERIN, at: 5 });
    expect(first).toMatchObject({ ok: true, account: { label: "Acme routines", driver: "claudeAgent", holderPrincipalId: ERIN, instanceId: ADDED, botIds: [], createdAt: 5 } });
    if (!first.ok) return;
    expect(first.account.id).toMatch(/^oba_/);
    expect(nameAccount(first.accounts, { label: "Again", driver: "claudeAgent", holderPrincipalId: ERIN, instanceId: ADDED, createdBy: ERIN, at: 6 })).toMatchObject({ ok: false, status: 409, code: "already_named" });
    expect(nameAccount([], { label: "Key", driver: "grok", holderPrincipalId: ERIN, instanceId: "grok", createdBy: ERIN, at: 6 })).toMatchObject({ ok: false, code: "driver_not_supported" });
    expect(nameAccount([], { label: "Nobody", driver: "codex", holderPrincipalId: "someone", instanceId: "codex", createdBy: ERIN, at: 6 })).toMatchObject({ ok: false, status: 400 });
  });

  it("names a 201st account and a bot past the old count, and keeps every stored account (D-20261117-122)", () => {
    const full = Array.from({ length: 200 }, (_, i) => named({ id: `oba_${i}`, instanceId: `claude-${i}` }));
    const more = nameAccount(full, { label: "One more", driver: "codex", holderPrincipalId: ERIN, instanceId: "codex", createdBy: ERIN, at: 6 });
    expect(more.ok).toBe(true);
    if (!more.ok) return;
    expect(more.accounts).toHaveLength(201);
    const crowded = named({ botIds: Array.from({ length: 2000 }, (_, i) => `bot_${i}`) });
    const added = addBotToAccount([crowded], crowded.id, "bot_more");
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.account.botIds).toHaveLength(2001);
    expect(parseOrgBotAccounts({ accounts: more.accounts })).toHaveLength(201);
  });

  it("a bot has one account per engine: naming it on another of the same engine moves it", () => {
    const accounts = [named({ botIds: ["bot_nimbus"] }), named({ id: "oba_second", instanceId: "claude" }), named({ id: "oba_codex", driver: "codex", instanceId: "codex", botIds: ["bot_nimbus"] })];
    const moved = addBotToAccount(accounts, "oba_second", "bot_nimbus");
    expect(moved).toMatchObject({ ok: true, movedFrom: { id: "oba_acme-claude" } });
    if (!moved.ok) return;
    expect(moved.accounts.map((account) => [account.id, account.botIds])).toEqual([["oba_acme-claude", []], ["oba_second", ["bot_nimbus"]], ["oba_codex", ["bot_nimbus"]]]);
    expect(grantsOfBot(moved.accounts, "bot_nimbus").map((grant) => [grant.accountId, grant.driver])).toEqual([["oba_second", "claudeAgent"], ["oba_codex", "codex"]]);
    expect(addBotToAccount(accounts, "oba_gone", "bot_nimbus")).toMatchObject({ ok: false, status: 404 });
  });

  it("takes a bot off one account or every account, and forgets deleted bots", () => {
    const accounts = [named({ botIds: ["a", "b"] }), named({ id: "oba_codex", driver: "codex", instanceId: "codex", botIds: ["a"] })];
    expect(removeBotFromAccounts(accounts, "a", "oba_codex").accounts.map((account) => account.botIds)).toEqual([["a", "b"], []]);
    const all = removeBotFromAccounts(accounts, "a", null);
    expect(all.left.map((account) => account.id)).toEqual(["oba_acme-claude", "oba_codex"]);
    expect(all.accounts.map((account) => account.botIds)).toEqual([["b"], []]);
    expect(removeBotFromAccounts(accounts, "z", null).left).toEqual([]);
    expect(forgetBots(accounts, (id) => id !== "a").map((account) => account.botIds)).toEqual([["b"], []]);
    expect(botsPaidByHolder(accounts, ERIN)).toEqual(["a", "b"]);
    expect(botsPaidByHolder(accounts, ADA)).toEqual([]);
  });

  it("a label is one trimmed line of at most 80 characters", () => {
    expect(cleanAccountLabel("  Acme\n routines ")).toBe("Acme routines");
    expect(cleanAccountLabel("")).toBeNull();
    expect(cleanAccountLabel("x".repeat(81))).toBeNull();
    expect(cleanAccountLabel(5)).toBeNull();
  });

  it("drops an entry that does not parse, a token included", () => {
    const parsed = parseOrgBotAccounts({ accounts: [named(), { ...named({ id: "oba_x" }), driver: "openai-compat" }, "junk", named()] });
    expect(parsed.map((account) => account.id)).toEqual(["oba_acme-claude"]);
    expect(Object.keys(parsed[0]!).sort()).toEqual(["botIds", "createdAt", "createdBy", "driver", "holderPrincipalId", "id", "instanceId", "label"]);
    expect(parseOrgBotAccounts({ accounts: [{ ...named(), accessToken: "never-kept" }] })[0]).not.toHaveProperty("accessToken");
  });
});

describe("the store", () => {
  const dirs: string[] = [];
  afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

  it("writes ids only, mode 0600, and reads them back; one store per data folder", () => {
    const dir = mkdtempSync(join(tmpdir(), "org-bot-accounts-"));
    dirs.push(dir);
    const store = orgBotAccountStore(dir);
    expect(orgBotAccountStore(dir)).toBe(store);
    expect(store.save([named({ botIds: ["bot_nimbus"] })])).toBe(true);
    expect(store.save([named({ botIds: ["bot_nimbus"] })])).toBe(false);
    const path = join(dir, ORG_BOT_ACCOUNTS_FILE);
    // Windows reports 0666 for a writable file. writeFileAtomic still applies
    // the owner-only ACL (#5258), which is the protection this asserts.
    expect(isOwnerOnlyProtected(path)).toBe(true);
    const text = readFileSync(path, "utf8");
    expect(JSON.parse(text)).toEqual({ version: 1, accounts: [named({ botIds: ["bot_nimbus"] })] });
    expect(text).not.toMatch(/token|secret|password/i);
    expect(new OrgBotAccountStore(path).grantsFor("bot_nimbus")).toEqual([{ accountId: "oba_acme-claude", driver: "claudeAgent", holderPrincipalId: ERIN, instanceId: ADDED }]);
    expect(new OrgBotAccountStore(path).grantsFor("bot_other")).toEqual([]);
  });

  it("an unreadable file starts empty", () => {
    const dir = mkdtempSync(join(tmpdir(), "org-bot-accounts-"));
    dirs.push(dir);
    const path = join(dir, ORG_BOT_ACCOUNTS_FILE);
    writeFileSync(path, "{ not json");
    expect(new OrgBotAccountStore(path).list()).toEqual([]);
  });
});
