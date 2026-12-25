// Security review of the security keys (2026-10-16): removing, turning off
// or loosening a deny or ask rule needs the person's key when they chose
// "rule-change". The routes ask `stepUp`; this records what they asked.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { CustomRuleStore } from "../rules/custom-rules-store.ts";
import { json, readBody } from "../harness/http.ts";
import { OwnerApprovalStore } from "../approvals/owner-approval-store.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { createCustomRuleRoutes } from "./custom-rules.ts";
import { createOwnerApprovalRoutes } from "./owner-approvals.ts";
import { dispatchRoutes, type RouteHandler } from "./table.ts";

const servers: Server[] = [];
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ME = "pr_alice";

async function serve() {
  const dir = mkdtempSync(join(tmpdir(), "sagax-rules-step-up-"));
  dirs.push(dir);
  const asked: string[] = [];
  const stepUp = (_auth: RequestAuth, _person: string, action: string, _detail: Record<string, unknown>, given: unknown) => {
    asked.push(action);
    return given === "ok" ? null : { status: 403, body: { code: "step_up_required", action } };
  };
  const custom = new CustomRuleStore(join(dir, "custom.json"));
  const ownerFile = join(dir, "owner.json");
  const owner = new OwnerApprovalStore(ownerFile);
  const other = "pr_other";
  const routes: RouteHandler[] = [
    createCustomRuleRoutes({ store: custom, manager: () => ME, ownedBots: () => [{ id: "bot-a", name: "Alpha" }], audit: () => {}, home: "/Users/alice", stepUp }),
    createOwnerApprovalRoutes({
      store: owner, manager: (auth) => auth.kind === "loopback" && auth.trust === "service" ? null
        : auth.kind === "session" ? auth.session.principalId ?? null : ME,
      ownedBots: (person) => person === ME ? [{ id: "bot-a", name: "Alpha", threadId: "t-a", alwaysAllow: ["mcp:files__read"] }] : [],
      ownerOf: (id) => id === "bot-a" ? ME : id === "bot-b" ? other : null, describeLegacy: (key) => key, revokeLegacy: () => {},
      audit: () => {}, stepUp,
    }),
  ];
  const auth = { kind: "loopback", scopes: ["admin", "client"] } as RequestAuth;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const caller: RequestAuth = req.headers["x-fixture-caller"] === "other"
      ? { kind: "session", via: "bearer", scopes: ["client"], session: {
        id: "fixture-other", tokenHash: "", label: "Fixture", scopes: ["client"],
        principalId: other, createdAt: 1, lastSeenAt: 1, expiresAt: 2,
      } }
      : req.headers["x-fixture-caller"] === "service" ? { kind: "loopback", scopes: ["client"], trust: "service" } : auth;
    if (!await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth: caller, json, readBody })) json(res, 404, {});
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, method: string, body?: unknown, caller = "owner") => {
    const response = await fetch(base + path, { method, headers: { "content-type": "application/json", "x-fixture-caller": caller }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() as any };
  };
  return { call, asked, custom, owner, ownerFile };
}

describe("custom rules: loosening a deny or ask rule needs the key", () => {
  it("removing, turning off or softening a deny rule asks; an allow rule does not", async () => {
    const { call, asked } = await serve();
    const deny = (await call("/api/custom-rules", "POST", { when: "la suppression de fichiers", behavior: "deny", botId: null }, )).body.rule;
    expect(asked).toEqual([]);
    expect((await call(`/api/custom-rules/${deny.id}`, "DELETE", {})).body).toMatchObject({ code: "step_up_required", action: "rules.remove" });
    expect((await call(`/api/custom-rules/${deny.id}`, "PATCH", { enabled: false })).status).toBe(403);
    expect((await call(`/api/custom-rules/${deny.id}`, "PATCH", { behavior: "ask" })).status).toBe(403);
    expect((await call(`/api/custom-rules/${deny.id}`, "PATCH", { when: "la suppression de fichiers dans /tmp" })).status).toBe(403);
    expect((await call(`/api/custom-rules/${deny.id}`, "DELETE", { stepUp: "ok" })).status).toBe(200);
    const ask = (await call("/api/custom-rules", "POST", { when: "l'envoi de courriel", behavior: "ask", botId: null })).body.rule;
    // an allow that also answers by email or text: the key to turn it on, none to turn it off
    const { rule } = (await call("/api/custom-rules", "POST", { when: "la lecture de fichiers dans ~/Documents", behavior: "allow", botId: null, stepUp: "ok" })).body;
    expect((await call(`/api/custom-rules/${rule.id}`, "PATCH", { outside: true })).status).toBe(403);
    expect((await call(`/api/custom-rules/${rule.id}`, "PATCH", { outside: true, stepUp: "ok" })).body.rule).toMatchObject({ outside: true });
    expect((await call(`/api/custom-rules/${rule.id}`, "PATCH", { outside: false })).body.rule).not.toHaveProperty("outside");
    // ask to deny tightens
    expect((await call(`/api/custom-rules/${ask.id}`, "PATCH", { behavior: "deny" })).status).toBe(200);
  });
});

describe("owner rules: removing a deny rule or widening a legacy allow needs the key", () => {
  it("asks for the key", async () => {
    const { call, owner } = await serve();
    const rule = owner.add({ ownerId: ME, botId: "bot-a", tool: "mcp__files__delete", scope: {}, behavior: "deny", description: "never delete" });
    expect((await call(`/api/approval-rules/${rule.id}`, "DELETE")).body).toMatchObject({ action: "rules.remove" });
    expect((await call(`/api/approval-rules/${rule.id}`, "PATCH", { behavior: "ask" })).body).toMatchObject({ action: "rules.remove" });
    expect((await call(`/api/approval-rules/${rule.id}`, "DELETE", { stepUp: "ok" })).status).toBe(200);
    const legacy = (await call("/api/approval-rules", "GET")).body.rules.find((row: any) => row.legacy);
    expect((await call(`/api/approval-rules/${legacy.id}`, "PATCH", { botId: null })).body).toMatchObject({ action: "approval-rules.allow" });
    const allow = owner.add({ ownerId: ME, botId: "bot-a", tool: "mcp__files__read", scope: {}, behavior: "allow", description: "read" });
    // removing an allow rule tightens
    expect((await call(`/api/approval-rules/${allow.id}`, "DELETE")).status).toBe(200);
  });
});

describe("confirmed manual rules", () => {
  it("needs the key for a new allow or a weaker replacement", async () => {
    const { call, owner } = await serve();
    const path = "/api/approval-rules";
    const draft = { confirmed: true, tool: "mcp__files__read", target: { kind: "arguments", values: { path: "/demo/a.txt" } }, botId: null };
    const deny = (await call(path, "POST", { ...draft, behavior: "deny" })).body.rule;
    expect(deny).toMatchObject({ manual: true, botId: null, scope: { path: "/demo/a.txt" } });
    expect((await call(path, "POST", { ...draft, behavior: "ask" })).body).toMatchObject({ action: "rules.remove" });
    expect((await call(path, "POST", { ...draft, behavior: "allow" })).body).toMatchObject({ action: "approval-rules.allow" });
    expect(owner.rulesOf(ME)).toEqual([deny]);
    const allow = await call(path, "POST", { ...draft, behavior: "allow", stepUp: "ok" });
    expect(allow).toMatchObject({ status: 200, body: { rule: { id: deny.id, behavior: "allow" } } });
    expect((await call(path, "POST", { ...draft, behavior: "allow", from: "admin", stepUp: "ok" })).status).toBe(400);
    expect((await call(path, "POST", { ...draft, behavior: "deny", target: { kind: "arguments", values: { limit: "10" } } })).status).toBe(400);
  });

  it("isolates people and services and reloads saved choices from disk", async () => {
    const { call, ownerFile } = await serve();
    const rules = "/api/approval-rules";
    const defaults = `${rules}/default`;
    const draft = { confirmed: true, behavior: "ask", tool: "Read", botId: "bot-a", target: { kind: "any" } };
    expect((await call(rules, "POST", draft, "other")).status).toBe(404);
    expect((await call(rules, "POST", draft, "service")).status).toBe(403);
    expect((await call(rules, "POST", draft)).status).toBe(201);
    expect((await call(rules, "GET", undefined, "other")).body.rules).toEqual([]);
    expect((await call(defaults, "PUT", { mode: "ask" })).status).toBe(200);
    expect((await call(defaults, "PUT", { mode: "full" }, "service")).status).toBe(403);
    expect((await call(defaults, "GET", undefined, "other")).body).toEqual({ mode: null });
    expect((await call(defaults, "PUT", { mode: "auto" }, "other")).status).toBe(403);
    expect((await call(defaults, "PUT", { mode: "auto", stepUp: "ok" }, "other")).status).toBe(200);
    const reloaded = new OwnerApprovalStore(ownerFile);
    expect(reloaded.rulesOf(ME)).toEqual([expect.objectContaining({ manual: true, scope: {} })]);
    expect(reloaded.defaultMode(ME)).toBe("ask");
    expect(reloaded.defaultMode("pr_other")).toBe("auto");
  });

  it("leaves conditions it cannot recognize unresolved", async () => {
    const { call } = await serve();
    const preview = await call("/api/approval-rules/preview", "POST", { sentence: "Deny tool Delete if the count exceeds ten" });
    expect(preview).toEqual({ status: 200, body: { draft: { behavior: "deny" }, missing: ["tool", "target", "botId"] } });
    const unowned = await call("/api/approval-rules/preview", "POST", { sentence: 'Ask tool Read on any target for bot "Unknown"' });
    expect(unowned.body).toMatchObject({ draft: { tool: "Read", target: { kind: "any" } }, missing: ["botId"] });
  });
});
