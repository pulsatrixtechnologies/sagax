// Review of #938 (2026-10-21): an Always allow someone else saved on an
// admin's card of a member's bot is listed to the bot's owner (and an
// admin) to remove, by the saver's name: never their id, never the real
// folder the command ran in.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { json, readBody } from "../harness/http.ts";
import { OwnerApprovalStore } from "../approvals/owner-approval-store.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { createOwnerApprovalRoutes } from "./owner-approvals.ts";
import { dispatchRoutes } from "./table.ts";

const servers: Server[] = [];
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const BOB = "pr_bob";
const ALICE = "pr_alice";

async function serve(more: Partial<Parameters<typeof createOwnerApprovalRoutes>[0]> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "sagax-shared-rules-"));
  dirs.push(dir);
  const store = new OwnerApprovalStore(join(dir, "owner.json"));
  const routes = [createOwnerApprovalRoutes({
    store, manager: () => BOB,
    ownedBots: () => [{ id: "bot-fern", name: "Fern", threadId: "t-fern" }],
    botName: () => "Fern",
    sharedBotRules: (_person, botId) => store.adminRulesForBot(botId),
    personName: (id) => (id === ALICE ? "Alice" : undefined),
    ownerOf: () => BOB, describeLegacy: (key) => key, revokeLegacy: () => {},
    audit: () => {}, ...more,
  })];
  const auth = { kind: "loopback", scopes: ["admin", "client"] } as RequestAuth;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody })) json(res, 404, {});
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const patch = async (id: string, body: unknown) => {
    const answer = await fetch(`${base}/api/approval-rules/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: answer.status, body: await answer.json() as any };
  };
  return { store, patch, get: async (path: string) => (await (await fetch(base + path)).json()) as any };
}

describe("rules saved on an admin's card, as the bot's owner sees them", () => {
  it("names who saved it, never their id nor the real folder", async () => {
    const { store, get } = await serve();
    store.add({ ownerId: ALICE, botId: "bot-fern", tool: "Bash", scope: { program: "npm", cwd: "/srv/sagax/home/bob/projects" }, behavior: "allow", description: "Run npm", from: "admin" });
    const row = (await get("/api/approval-rules?botId=bot-fern")).rules.find((rule: any) => rule.byOther);
    expect(row).toMatchObject({ botId: "bot-fern", scope: { program: "npm" }, byOther: true, savedBy: "Alice", from: "admin", botName: "Fern" });
    expect(row).not.toHaveProperty("ownerId");
    expect(row.scope).not.toHaveProperty("cwd");
  });
});

describe("whether a rule also answers what comes by email or by text [M-20261224-016]", () => {
  const WRITE = { ownerId: BOB, botId: "bot-fern", tool: "parcels__write_file", scope: {}, behavior: "allow" as const, description: "Change files" };

  it("is off on every rule until the person turns it on, and listed with it", async () => {
    const { store, get, patch } = await serve();
    const { id } = store.add(WRITE);
    const listed = async () => (await get("/api/approval-rules")).rules[0];
    expect(await listed()).not.toHaveProperty("outside");
    expect(await patch(id, { outside: true })).toMatchObject({ status: 200, body: { rule: { id, outside: true } } });
    expect(await listed()).toMatchObject({ outside: true });
    expect((await patch(id, { description: "Mine" })).body.rule).toMatchObject({ outside: true });
    expect((await patch(id, { outside: false })).body.rule).not.toHaveProperty("outside");
    expect((await patch(id, { outside: "yes" })).status).toBe(400);
  });

  it("asks for the security key the person chose for their rules when it is turned on, never when it is turned off", async () => {
    const asked: unknown[] = [];
    const { store, patch } = await serve({ stepUp: (_auth, _person, action, detail) => { asked.push([action, detail]); return { status: 401, body: {} }; } });
    const { id } = store.add(WRITE);
    expect((await patch(id, { outside: true })).status).toBe(401);
    expect(asked).toEqual([["approval-rules.allow", { id, outside: true }]]);
    expect(store.rulesOf(BOB)[0]).not.toHaveProperty("outside");
    store.update(BOB, id, { outside: true });
    expect((await patch(id, { outside: false })).status).toBe(200);
  });

  it("a caller that is no person changes nothing, on or off", async () => {
    const { store, patch } = await serve({ manager: () => null });
    const { id } = store.add(WRITE);
    expect((await patch(id, { outside: true })).status).toBe(403);
    expect(store.rulesOf(BOB)[0]).not.toHaveProperty("outside");
    store.update(BOB, id, { outside: true });
    expect((await patch(id, { outside: false })).status).toBe(403);
    expect(store.rulesOf(BOB)[0]).toMatchObject({ outside: true });
  });

  it("said on an earlier per-bot grant, makes it a rule of the person's own that says so", async () => {
    const revoked: string[] = [];
    const { store, get, patch } = await serve({ ownedBots: () => [{ id: "bot-fern", name: "Fern", threadId: "t-fern", alwaysAllow: ["mcp:parcels__write_file"] }], revokeLegacy: (_bot, key) => { revoked.push(key); } });
    const { id } = (await get("/api/approval-rules")).rules[0];
    expect((await patch(id, { outside: true })).body.rule).toMatchObject({ tool: "parcels__write_file", botId: "bot-fern", outside: true });
    expect(revoked).toEqual(["mcp:parcels__write_file"]);
    expect(store.rulesOf(BOB)).toHaveLength(1);
  });
});
