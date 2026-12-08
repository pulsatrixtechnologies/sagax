// The console's accounts for bots (server/org/org-admin-bot-accounts.ts,
// D-20261207-039, -044, -045) with faked dependencies.
import { describe, expect, it } from "vitest";

import { botAccountsRoutes, type BotAccountNotice, type BotAccountsDeps, type NameableSignIn } from "./org-admin-bot-accounts.ts";
import type { OrgBotAccount } from "./org-bot-accounts.ts";
import { fakeConsole } from "../testing/console-context.ts";

const ADA = "pr_00000000-0000-4000-8000-00000000000a";
const ERIN = "pr_00000000-0000-4000-8000-00000000000e";
const ADDED = "claude-99999999-8888-4777-8666-555555555555";

function setup(options: { signIns?: NameableSignIn[] } = {}) {
  let accounts: OrgBotAccount[] = [];
  const told: BotAccountNotice[] = [];
  const bots: Record<string, { id: string; name: string; ownerPrincipalId: string }> = {
    bot_nimbus: { id: "bot_nimbus", name: "Nimbus", ownerPrincipalId: ADA },
    bot_erins: { id: "bot_erins", name: "Comet", ownerPrincipalId: ERIN },
  };
  const deps: BotAccountsDeps = {
    accounts: () => accounts.map((account) => ({ ...account, botIds: [...account.botIds] })),
    save: (next) => { accounts = [...next]; },
    person: (principalId) => ({ principalId, sub: null, name: principalId === ERIN ? "Erin" : "Ada" }),
    signIns: (principalId) => principalId === ERIN ? options.signIns ?? [{ driver: "claudeAgent", instanceId: ADDED, engine: "Claude", label: "routines@acme.example", added: true, state: "connected" }] : [],
    state: (account) => account.label === "Spent" ? { state: "limited", until: 99 } : { state: "connected" },
    bot: (botId) => bots[botId] ?? null,
    engineName: (driver) => driver === "claudeAgent" ? "Claude" : driver,
    tell: (notice) => { told.push(notice); },
    now: () => 7,
  };
  return { console: fakeConsole(botAccountsRoutes(deps)), told, accounts: () => accounts };
}

describe("bot-accounts", () => {
  it("every route is the admin's", () => {
    expect(botAccountsRoutes({} as BotAccountsDeps).map((route) => `${route.method} ${route.path} ${route.min}`)).toEqual([
      "GET bot-accounts admin",
      "GET bot-accounts/sign-ins admin",
      "POST bot-accounts admin",
      "POST bot-accounts/{id}/test admin",
      "POST bot-accounts/{id}/remove admin",
      "POST bot-accounts/{id}/bots admin",
      "POST bot-accounts/{id}/bots/{bot}/remove admin",
    ]);
  });

  it("names one of the console person's own sign-ins, never someone else's, and lists it", async () => {
    const { console } = setup();
    expect((await console.call("GET", "bot-accounts/sign-ins", { principalId: ERIN })).body.signIns).toEqual([
      { driver: "claudeAgent", instanceId: ADDED, engine: "Claude", label: "routines@acme.example", added: true, state: "connected" },
    ]);
    // Ada has no such sign-in here: naming Erin's from Ada's console is refused
    expect(await console.call("POST", "bot-accounts", { principalId: ADA, body: { label: "Acme", driver: "claudeAgent", instanceId: ADDED } })).toMatchObject({ status: 400, body: { code: "sign_in_not_found" } });
    const named = await console.call("POST", "bot-accounts", { principalId: ERIN, body: { label: " Acme routines ", driver: "claudeAgent", instanceId: ADDED } });
    expect(named).toMatchObject({ status: 201, body: { account: { label: "Acme routines", provider: "claudeAgent", engine: "Claude", holder: { principalId: ERIN, name: "Erin" }, instanceId: ADDED, state: "connected", createdAt: 7, bots: [] } } });
    expect(console.records.at(-1)).toMatchObject({ category: "engine", action: "bot_accounts.name", after: { label: "Acme routines", provider: "claudeAgent" } });
    // once named, it is no longer offered, and naming it again is refused
    expect((await console.call("GET", "bot-accounts/sign-ins", { principalId: ERIN })).body.signIns).toEqual([]);
    expect(await console.call("POST", "bot-accounts", { principalId: ERIN, body: { label: "Again", driver: "claudeAgent", instanceId: ADDED } })).toMatchObject({ status: 409, body: { code: "already_named" } });
    expect((await console.call("GET", "bot-accounts")).body.accounts).toHaveLength(1);
  });

  it("refuses a body that is not { label, driver, instanceId }, a key engine and a label too long", async () => {
    const { console } = setup();
    expect((await console.call("POST", "bot-accounts", { principalId: ERIN, body: { label: "A", driver: "claudeAgent", instanceId: ADDED, token: "x" } })).status).toBe(400);
    expect(await console.call("POST", "bot-accounts", { principalId: ERIN, body: { label: "A", driver: "grok", instanceId: "grok" } })).toMatchObject({ status: 400, body: { code: "driver_not_supported" } });
    expect((await console.call("POST", "bot-accounts", { principalId: ERIN, body: { label: "x".repeat(81), driver: "claudeAgent", instanceId: ADDED } })).status).toBe(400);
  });

  it("names a bot at once and tells its owner; taking it off tells them too (D-20261207-044)", async () => {
    const { console, told, accounts } = setup();
    const id = (await console.call("POST", "bot-accounts", { principalId: ERIN, body: { label: "Acme routines", driver: "claudeAgent", instanceId: ADDED } })).body.account.id;
    const added = await console.call("POST", `bot-accounts/${id}/bots`, { principalId: ERIN, body: { botId: "bot_nimbus" } });
    expect(added).toMatchObject({ status: 200, body: { account: { bots: [{ id: "bot_nimbus", name: "Nimbus", owner: { principalId: ADA } }] } } });
    expect(accounts()[0]!.botIds).toEqual(["bot_nimbus"]);
    expect(told.map((notice) => [notice.kind, notice.bot.id, notice.adminPrincipalId])).toEqual([["bot_added", "bot_nimbus", ERIN]]);
    expect(console.records.at(-1)).toMatchObject({ category: "bot", action: "bot_accounts.bot_add", target: { kind: "bot", id: "bot_nimbus", name: "Nimbus" } });
    // naming it again changes nothing and tells nobody
    await console.call("POST", `bot-accounts/${id}/bots`, { principalId: ERIN, body: { botId: "bot_nimbus" } });
    expect(told).toHaveLength(1);
    // the administrator's own bot: no notice to themselves
    await console.call("POST", `bot-accounts/${id}/bots`, { principalId: ERIN, body: { botId: "bot_erins" } });
    expect(told).toHaveLength(1);
    expect(await console.call("POST", `bot-accounts/${id}/bots`, { principalId: ERIN, body: { botId: "bot_gone" } })).toMatchObject({ status: 404, body: { code: "bot_not_found" } });
    const removed = await console.call("POST", `bot-accounts/${id}/bots/bot_nimbus/remove`, { principalId: ERIN });
    expect(removed.body.account.bots.map((bot: { id: string }) => bot.id)).toEqual(["bot_erins"]);
    expect(told.at(-1)).toMatchObject({ kind: "bot_removed", bot: { id: "bot_nimbus" } });
  });

  it("test says the account's state; remove takes it away and tells every named bot's owner", async () => {
    const { console, told, accounts } = setup();
    const id = (await console.call("POST", "bot-accounts", { principalId: ERIN, body: { label: "Spent", driver: "claudeAgent", instanceId: ADDED } })).body.account.id;
    expect(await console.call("POST", `bot-accounts/${id}/test`, { principalId: ERIN })).toMatchObject({ status: 200, body: { state: "limited", until: 99 } });
    await console.call("POST", `bot-accounts/${id}/bots`, { principalId: ERIN, body: { botId: "bot_nimbus" } });
    expect(await console.call("POST", `bot-accounts/${id}/remove`, { principalId: ERIN })).toMatchObject({ status: 200, body: { ok: true, accounts: [] } });
    expect(accounts()).toEqual([]);
    expect(told.at(-1)).toMatchObject({ kind: "account_removed", bot: { id: "bot_nimbus" } });
    expect(console.records.at(-1)).toMatchObject({ action: "bot_accounts.remove" });
    expect(await console.call("POST", `bot-accounts/${id}/test`)).toMatchObject({ status: 404, body: { code: "account_not_found" } });
  });

  it("answers ids and labels, never a token", async () => {
    const { console } = setup();
    await console.call("POST", "bot-accounts", { principalId: ERIN, body: { label: "Acme routines", driver: "claudeAgent", instanceId: ADDED } });
    expect(JSON.stringify((await console.call("GET", "bot-accounts")).body)).not.toMatch(/token|secret|password/i);
  });
});
