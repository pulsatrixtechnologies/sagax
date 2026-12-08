// A bot's organization accounts for its owner (D-20261207-044): they see the
// accounts paying their bot's routines and take the bot off, without an admin.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { json, readBody } from "../harness/http.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { OrgBotAccount } from "../org/org-bot-accounts.ts";
import { createBotOrgAccountsRoutes } from "./bot-org-accounts.ts";
import { dispatchRoutes } from "./table.ts";

const ADA = "pr_00000000-0000-4000-8000-00000000000a";
const ERIN = "pr_00000000-0000-4000-8000-00000000000e";
const BOB = "pr_00000000-0000-4000-8000-00000000000b";

const servers: Server[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((s) => new Promise((d) => s.close(d)))); });

const session = (principalId: string, admin = false): RequestAuth =>
  ({ kind: "session", scopes: admin ? ["admin", "client"] : ["client"], session: { id: `s-${principalId}`, principalId } } as unknown as RequestAuth);

type Listed = { accounts: Array<{ id: string }> };

const account = (fields: Partial<OrgBotAccount>): OrgBotAccount => ({
  id: "oba_acme-claude", label: "Acme routines", driver: "claudeAgent", holderPrincipalId: ERIN, instanceId: "claude",
  botIds: ["bot_nimbus"], createdAt: 1, createdBy: ERIN, ...fields,
});

async function serve(auth: RequestAuth, organization = true) {
  const owners: Record<string, string> = { bot_nimbus: ADA };
  let accounts = [account({}), account({ id: "oba_acme-codex", label: "Acme Codex", driver: "codex", instanceId: "codex" }), account({ id: "oba_other", botIds: ["bot_other"] })];
  const audits: unknown[] = [];
  const routes = [createBotOrgAccountsRoutes({
    organization: () => organization,
    bot: (id) => owners[id] ? { id, name: "Nimbus" } : null,
    mayManage: (a, botId) => a.kind === "session" && (a.scopes.includes("admin") || a.session.principalId === owners[botId]),
    accounts: () => accounts,
    save: (next) => { accounts = [...next]; },
    engineName: (driver) => driver === "codex" ? "Codex" : "Claude",
    audit: (_a, _r, detail) => audits.push(detail),
  })];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const handled = await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody });
    if (!handled) json(res, 404, { from: "inline" });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (method: string, body?: unknown): Promise<Response> => fetch(`${base}/api/bots/bot_nimbus/org-accounts`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { call, audits, accounts: () => accounts };
}

describe("a bot's organization accounts, for its owner (D-20261207-044)", () => {
  it("the owner sees the accounts paying the bot's routines and takes it off one, then all, audited", async () => {
    const { call, audits, accounts } = await serve(session(ADA));
    expect(await (await call("GET")).json()).toEqual({ accounts: [
      { id: "oba_acme-claude", label: "Acme routines", provider: "claudeAgent", engine: "Claude" },
      { id: "oba_acme-codex", label: "Acme Codex", provider: "codex", engine: "Codex" },
    ] });
    const one = await call("PATCH", { leave: "oba_acme-codex" });
    expect(one.status).toBe(200);
    expect(((await one.json()) as Listed).accounts.map((entry) => entry.id)).toEqual(["oba_acme-claude"]);
    expect(audits).toEqual([{ bot: { id: "bot_nimbus", name: "Nimbus" }, left: [{ id: "oba_acme-codex", label: "Acme Codex" }] }]);
    expect(((await (await call("PATCH", { leave: "all" })).json()) as Listed).accounts).toEqual([]);
    // another bot's account is untouched
    expect(accounts().find((entry) => entry.id === "oba_other")!.botIds).toEqual(["bot_other"]);
    // nothing left: no row
    await call("PATCH", { leave: "all" });
    expect(audits).toHaveLength(2);
  });

  it("an admin may too; anyone else is refused", async () => {
    expect((await (await serve(session(BOB, true))).call("PATCH", { leave: "all" })).status).toBe(200);
    const bob = await serve(session(BOB));
    const refused = await bob.call("PATCH", { leave: "all" });
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { code?: string }).code).toBe("bot_org_accounts_owner_only");
    expect(bob.accounts()[0]!.botIds).toEqual(["bot_nimbus"]);
  });

  it("a body that is not { leave } is refused; a solo server has no such setting", async () => {
    const { call } = await serve(session(ADA));
    expect((await call("PATCH", { leave: "../x" })).status).toBe(400);
    expect((await call("PATCH", { leave: "all", more: 1 })).status).toBe(400);
    expect((await call("DELETE")).status).toBe(405);
    expect((await (await serve(session(ADA), false)).call("GET")).status).toBe(404);
  });
});
