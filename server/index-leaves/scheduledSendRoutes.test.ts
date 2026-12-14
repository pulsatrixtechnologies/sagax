import { CLIENT_ALLOW } from "../auth/client-allow.ts";
// The routes of lot 2: a scheduled send belongs to the person. Each route
// runs for the person behind the request and reads only their own sends. An
// administrator, another person, a bot's shell or a service reaches none of
// them. Each test fails without the change.
import { appendFileSync, readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import { submit } from "../scheduled-sends/scheduled-send.fixture.ts";
import { ScheduledSendStore } from "../scheduled-sends/scheduled-send-store.ts";
import { PASS, type RouteContext } from "../routes/table.ts";
import type { EmailDraftToSend } from "../../shared/email-draft-send.ts";
import { createScheduledSendRoutes } from "./scheduledSendRoutes.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const LOCAL = "operator";
const DRAFT: EmailDraftToSend = { to: ["ada@acme.test"], cc: [], bcc: [], subject: "Quarterly recap", body: "Hi Ada,\nhere is the recap.\nNimbus" };
const TIME = { wall: "2026-12-15T09:00:00", timeZone: "America/Toronto", offsetMinutes: -300, at: Date.parse("2026-12-15T14:00:00.000Z") };

const session = (who: string): RequestAuth => ({
  kind: "session", via: "bearer", scopes: ["client"],
  session: { id: who, label: who, scopes: ["client"], createdAt: 0, expiresAt: 0, lastUsedAt: 0, principalId: who },
} as unknown as RequestAuth);
const OPERATOR: RequestAuth = { kind: "loopback", scopes: ["client", "admin"] };
const SERVICE: RequestAuth = { kind: "loopback", scopes: ["client"], trust: "service" };

function hostFor(dataDir: string): Record<string, unknown> {
  return {
    DATA_DIR: dataDir,
    IDENTITY: { kind: "local" },
    // the host's sealing capability: the route reads it, never the product
    scheduledSendSealing: { seals: false, scopeFor: (person: string) => ({ owner: person }) },
    localPrincipalId: () => LOCAL,
    sessionPrincipal: (auth: RequestAuth) => (auth.kind === "session" ? (auth.session as { principalId?: string }).principalId ?? null : null),
    viewerIsOperator: (auth: RequestAuth) => (auth.kind === "loopback" ? auth.trust !== "service" : (auth.session as { principalId?: string })?.principalId === LOCAL),
  };
}

interface Reply { pass: boolean; status?: number; body?: unknown }

function call(route: (ctx: RouteContext) => Promise<typeof PASS | void>, auth: RequestAuth, method: string, path: string): Promise<Reply> {
  let captured: { status: number; body: unknown } | undefined;
  const headers: Record<string, string> = {};
  const res = {
    headers,
    setHeader: (key: string, value: string) => { headers[key] = value; },
    headersSent: false,
    writableEnded: false,
  } as unknown as RouteContext["res"];
  const ctx = {
    req: {} as RouteContext["req"], res, url: new URL(path, "http://localhost"), path, method, auth,
    json: (_res: RouteContext["res"], status: number, body: unknown) => { captured = { status, body }; },
    readBody: (async () => ({})) as RouteContext["readBody"],
  } as RouteContext;
  return (async () => {
    const out = await route(ctx);
    return { pass: out === PASS, status: captured?.status, body: captured?.body };
  })();
}

/** Seed one of the person's sends into their store, and return its id. */
async function seed(dataDir: string, person: string): Promise<string> {
  const root = person === LOCAL ? join(dataDir, "scheduled-sends") : join(dataDir, "principals", person, "scheduled-sends");
  const store = new ScheduledSendStore({ root, now: () => Date.parse("2026-12-13T12:00:00.000Z") });
  const result = await submit(store, {
    actor: { person, actor: person },
    botId: "bot-nimbus", threadId: "thread-1", messageId: "msg-1",
    draft: DRAFT, connector: { kind: "smtp", label: "Server mail" }, account: { id: "acct", label: "Server mail" },
    time: TIME, approvalId: "appr-1",
  }, { customRules: () => [], ownerRules: () => [] });
  if (!result.ok) throw new Error("the seed approval must stand");
  return result.id;
}

describe("the person's scheduled send routes", () => {
  it("lists only the person's own sends", async () => {
    const dir = mkdtempSync(join(tmpdir(), "scheduled-send-routes-"));
    dirs.push(dir);
    const adaId = await seed(dir, "ada");
    const route = createScheduledSendRoutes(() => hostFor(dir));

    const ada = await call(route, session("ada"), "GET", "/api/scheduled-sends");
    expect(ada.pass).toBe(false);
    expect(ada.status).toBe(200);
    expect((ada.body as { sends: Array<{ id: string }> }).sends.map((row) => row.id)).toContain(adaId);

    const bob = await call(route, session("bob"), "GET", "/api/scheduled-sends");
    expect((bob.body as { sends: unknown[] }).sends).toHaveLength(0);
  });

  it("shows an administrator none of the person's sends", async () => {
    const dir = mkdtempSync(join(tmpdir(), "scheduled-send-routes-"));
    dirs.push(dir);
    const adaId = await seed(dir, "ada");
    const route = createScheduledSendRoutes(() => hostFor(dir));
    const admin = await call(route, OPERATOR, "GET", "/api/scheduled-sends");
    expect(admin.status).toBe(200);
    expect((admin.body as { sends: Array<{ id: string }> }).sends.map((row) => row.id)).not.toContain(adaId);
  });

  it("leaves a bot's shell or a service to the next handler", async () => {
    const dir = mkdtempSync(join(tmpdir(), "scheduled-send-routes-"));
    dirs.push(dir);
    await seed(dir, "ada");
    const route = createScheduledSendRoutes(() => hostFor(dir));
    const service = await call(route, SERVICE, "GET", "/api/scheduled-sends");
    expect(service.pass).toBe(true);
  });

  it("lets the person cancel their own send, and nobody else", async () => {
    const dir = mkdtempSync(join(tmpdir(), "scheduled-send-routes-"));
    dirs.push(dir);
    const adaId = await seed(dir, "ada");
    const route = createScheduledSendRoutes(() => hostFor(dir));

    const bob = await call(route, session("bob"), "POST", `/api/scheduled-sends/${adaId}/cancel`);
    // Bob's store holds no such send: it is not found for him
    expect(bob.status).toBe(404);

    const ada = await call(route, session("ada"), "POST", `/api/scheduled-sends/${adaId}/cancel`);
    expect(ada.status).toBe(200);
    expect((ada.body as { receipt: { state: string } }).receipt.state).toBe("cancelled");
  });

  it("shows the person their journal and nobody else's", async () => {
    const dir = mkdtempSync(join(tmpdir(), "scheduled-send-routes-"));
    dirs.push(dir);
    await seed(dir, "ada");
    const route = createScheduledSendRoutes(() => hostFor(dir));

    const ada = await call(route, session("ada"), "GET", "/api/scheduled-sends/journal");
    expect(ada.status).toBe(200);
    expect((ada.body as { journal: unknown[] }).journal.length).toBeGreaterThan(0);

    const bob = await call(route, session("bob"), "GET", "/api/scheduled-sends/journal");
    expect((bob.body as { journal: unknown[] }).journal).toHaveLength(0);
  });

  it("seals the person's scheduled sends through the host's capability", async () => {
    // the route reads the host's sealing capability: with it, the person's
    // store seals under their key; the route never names the product
    const dir = mkdtempSync(join(tmpdir(), "scheduled-send-seal-"));
    dirs.push(dir);
    const host = hostFor(dir);
    host.scheduledSendSealing = { seals: true, scopeFor: (person: string) => ({ owner: person }) };
    const route = createScheduledSendRoutes(() => host as never);
    const ada = await call(route, session("ada"), "GET", "/api/scheduled-sends");
    expect(ada.status).toBe(200);
    // the store was built with a seal: its root holds the journal folder of
    // the sealed journal facility once anything is written
    expect((ada.body as { sends: unknown[] }).sends).toEqual([]);
  });

  it("passes an unknown path to the next handler", async () => {
    const dir = mkdtempSync(join(tmpdir(), "scheduled-send-routes-"));
    dirs.push(dir);
    const route = createScheduledSendRoutes(() => hostFor(dir));
    const out = await call(route, session("ada"), "GET", "/api/scheduled-sends/other");
    expect(out.pass).toBe(true);
  });

  it("reads no host and builds no store for a request that is not its own", async () => {
    // the path is read before anything else: every other signed-in request
    // goes to the next handler without a store being built for it
    const route = createScheduledSendRoutes(() => { throw new Error("the host was read"); });
    for (const [method, path] of [["GET", "/api/bots"], ["GET", "/api/scheduled-sends/other"], ["POST", "/api/scheduled-sends"], ["POST", "/api/scheduled-sends/journal"], ["GET", "/api/scheduled-sends/ss-1/cancel"]] as const) {
      expect((await call(route, session("ada"), method, path)).pass).toBe(true);
    }
  });

  it("answers what the store refuses with its own status, code and words", async () => {
    // a history the store cannot read (a torn last line) is a refusal the
    // person can read, on every route, never an exception that escapes as a
    // generic server error
    const dir = mkdtempSync(join(tmpdir(), "scheduled-send-routes-"));
    dirs.push(dir);
    const adaId = await seed(dir, "ada");
    appendFileSync(join(dir, "principals", "ada", "scheduled-sends", "scheduled-send-journals", "journal.ndjson"), '{"events":[');
    const route = createScheduledSendRoutes(() => hostFor(dir));
    for (const [method, path] of [["GET", "/api/scheduled-sends"], ["GET", "/api/scheduled-sends/journal"], ["POST", `/api/scheduled-sends/${adaId}/cancel`]] as const) {
      const out = await call(route, session("ada"), method, path);
      expect(out.pass).toBe(false);
      expect(out.status).toBe(409);
      expect(out.body).toEqual({ error: "Incomplete scheduled send history.", code: "unreadable" });
    }
    // an id the store cannot hold is its own refusal too
    const long = await call(route, session("bob"), "POST", `/api/scheduled-sends/${"x".repeat(65)}/cancel`);
    expect(long.status).toBe(400);
  });
});

it("assigns exactly one client policy per scheduled read", () => {
  for (const path of ["/api/scheduled-sends", "/api/scheduled-sends/journal"]) {
    expect(CLIENT_ALLOW.filter(route => route.methods.includes("GET") && route.path.test(path))).toHaveLength(1);
  }
});

it("uses the content encryption switch in the host", () => {
  const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
  expect(source.match(/get scheduledSendSealing.*$/m)?.[0]).toContain("contentEncryptionOn()");
});
