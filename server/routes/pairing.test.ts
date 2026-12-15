// Characterization: companion pair and admin pairing refusals / happy paths.
import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import {
  createCompanionPairRoutes,
  createPairingAdminRoutes,
  linkFallbackOrigin,
  type CompanionPairRouteDeps,
  type PairingAdminRouteDeps,
} from "./pairing.ts";
import { PASS, type PreAuthRouteContext, type RouteContext } from "./table.ts";

const sessionAuth = {
  kind: "session",
  via: "bearer",
  scopes: ["admin", "client"],
  session: {
    id: "sess-1",
    label: "Phone",
    scopes: ["admin", "client"],
    expiresAt: Date.now() + 60_000,
    principalId: "person:1",
  },
} as unknown as RequestAuth;

function companionDeps(over: Partial<CompanionPairRouteDeps> = {}): CompanionPairRouteDeps {
  return {
    sessions: {
      exchange: () => ({
        ok: true,
        token: "tok",
        session: { id: "s1", label: "Phone", createdAt: 1, lastSeenAt: 2 },
      }),
    },
    serverName: () => "Fixture",
    ...over,
  };
}

function adminDeps(over: Partial<PairingAdminRouteDeps> = {}): PairingAdminRouteDeps {
  return {
    identityKind: () => "solo",
    sessions: {
      isLive: () => true,
      openPairing: () => ({ id: "p1", code: "ABCD1234EFGH", credential: "cred", expiresAt: 9 }),
      openPairings: () => [],
      cancelPairing: () => true,
    },
    actorPrincipalId: () => "person:1",
    publicUrl: () => "https://bots.example.test",
    serverName: () => "Fixture",
    orgAdminCaller: () => false,
    ...over,
  };
}

function preCtx(path: string, method = "POST", headers: Record<string, string> = {}) {
  const sent: Array<{ status: number; body: unknown }> = [];
  const context = {
    req: { headers } as IncomingMessage,
    res: { setHeader: () => {}, headersSent: false, writableEnded: false } as unknown as ServerResponse,
    url: new URL(`http://x${path}`),
    path,
    method,
    auth: null,
    json: ((_res: unknown, status: number, payload: unknown) => { sent.push({ status, body: payload }); }) as PreAuthRouteContext["json"],
    readBody: (async () => ({})) as PreAuthRouteContext["readBody"],
  } satisfies PreAuthRouteContext;
  return { context, sent };
}

function authedCtx(path: string, method = "GET", auth: RequestAuth = sessionAuth, body: unknown = {}) {
  const sent: Array<{ status: number; body: unknown }> = [];
  const context = {
    req: { headers: {} } as IncomingMessage,
    res: { setHeader: () => {}, headersSent: false, writableEnded: false } as unknown as ServerResponse,
    url: new URL(`http://x${path}`),
    path,
    method,
    auth,
    json: ((_res: unknown, status: number, payload: unknown) => { sent.push({ status, body: payload }); }) as RouteContext["json"],
    readBody: (async () => body) as RouteContext["readBody"],
  } satisfies RouteContext;
  return { context, sent };
}

describe("createCompanionPairRoutes", () => {
  it("passes foreign paths", async () => {
    const route = createCompanionPairRoutes(companionDeps());
    expect(await route(preCtx("/api/auth/pair").context)).toBe(PASS);
  });

  it("refuses non-JSON with 415", async () => {
    const route = createCompanionPairRoutes(companionDeps());
    const call = preCtx("/api/pair", "POST");
    await route(call.context);
    expect(call.sent[0]?.status).toBe(415);
  });

  it("forwards exchange refusal", async () => {
    const route = createCompanionPairRoutes(companionDeps({
      sessions: { exchange: () => ({ ok: false, status: 429, error: "slow down", code: "rate" }) },
    }));
    const call = preCtx("/api/pair", "POST", { "content-type": "application/json" });
    call.context.readBody = async () => ({ credential: "x" });
    await route(call.context);
    expect(call.sent[0]?.status).toBe(429);
  });

  it("happy path returns companion shape", async () => {
    const route = createCompanionPairRoutes(companionDeps());
    const call = preCtx("/api/pair", "POST", { "content-type": "application/json" });
    call.context.readBody = async () => ({ credential: "good", deviceName: "iPhone" });
    await route(call.context);
    expect(call.sent[0]?.status).toBe(200);
    expect(call.sent[0]?.body).toMatchObject({
      token: "tok",
      device: { id: "s1", name: "Phone" },
      serverName: "Fixture",
    });
  });

  it("keeps the custom name beside the model in the session label (#5611, #5619)", async () => {
    const exchange = vi.fn(() => ({
      ok: true as const,
      token: "tok",
      session: { id: "s1", label: "iPhone 16 Pro · Ada's iPhone", createdAt: 1, lastSeenAt: 2 },
    }));
    const route = createCompanionPairRoutes(companionDeps({
      sessions: { exchange },
    }));
    const call = preCtx("/api/pair", "POST", { "content-type": "application/json" });
    call.context.readBody = async () => ({
      credential: "good",
      deviceName: "Ada's iPhone",
      deviceModel: "  iPhone 16 Pro  ",
    });
    await route(call.context);
    expect(exchange).toHaveBeenCalledWith(expect.objectContaining({
      label: "iPhone 16 Pro · Ada's iPhone",
    }));
    expect(call.sent[0]?.status).toBe(200);
  });

  it("falls back to deviceName when deviceModel is empty (#5611)", async () => {
    const exchange = vi.fn(() => ({
      ok: true as const,
      token: "tok",
      session: { id: "s1", label: "Ada's iPhone", createdAt: 1, lastSeenAt: 2 },
    }));
    const route = createCompanionPairRoutes(companionDeps({
      sessions: { exchange },
    }));
    const call = preCtx("/api/pair", "POST", { "content-type": "application/json" });
    call.context.readBody = async () => ({
      credential: "good",
      deviceName: "Ada's iPhone",
      deviceModel: "   ",
    });
    await route(call.context);
    expect(exchange).toHaveBeenCalledWith(expect.objectContaining({ label: "Ada's iPhone" }));
  });
});

describe("createPairingAdminRoutes", () => {
  it("passes foreign paths", async () => {
    const route = createPairingAdminRoutes(adminDeps());
    expect(await route(authedCtx("/api/auth/session").context)).toBe(PASS);
  });

  it("refuses mint when session ended mid-body (401)", async () => {
    const route = createPairingAdminRoutes(adminDeps({
      sessions: { ...adminDeps().sessions, isLive: () => false },
    }));
    const call = authedCtx("/api/auth/pairing", "POST");
    await route(call.context);
    expect(call.sent[0]?.status).toBe(401);
  });

  it("org session without principal is 403", async () => {
    const route = createPairingAdminRoutes(adminDeps({
      identityKind: () => "perspicax",
      actorPrincipalId: () => "",
    }));
    const call = authedCtx("/api/auth/pairing", "POST");
    await route(call.context);
    expect(call.sent[0]?.status).toBe(403);
    expect(call.sent[0]?.body).toMatchObject({ code: "principal_required" });
  });

  it("scope exceeds session is 403", async () => {
    const narrow = {
      kind: "session",
      via: "bearer",
      scopes: ["client"],
      session: {
        id: "sess-1",
        label: "Phone",
        scopes: ["client"],
        expiresAt: Date.now() + 60_000,
        principalId: "person:1",
      },
    } as unknown as RequestAuth;
    const route = createPairingAdminRoutes(adminDeps({ identityKind: () => "perspicax" }));
    const call = authedCtx("/api/auth/pairing", "POST", narrow, { scopes: ["admin"] });
    await route(call.context);
    expect(call.sent[0]?.status).toBe(403);
    expect(call.sent[0]?.body).toMatchObject({ code: "scope_exceeds_session" });
  });

  it("open pairing happy path", async () => {
    const route = createPairingAdminRoutes(adminDeps());
    const call = authedCtx("/api/auth/pairing", "POST", sessionAuth, {});
    await route(call.context);
    expect(call.sent[0]?.status).toBe(200);
    expect(call.sent[0]?.body).toMatchObject({ id: "p1", serverName: "Fixture" });
  });

  it("lists open pairings", async () => {
    const route = createPairingAdminRoutes(adminDeps({
      sessions: { ...adminDeps().sessions, openPairings: () => [{ id: "p1", scopes: ["client"] }] },
    }));
    const call = authedCtx("/api/auth/pairing");
    await route(call.context);
    expect(call.sent[0]?.body).toEqual({
      pairings: [{ id: "p1", scopes: ["client"] }],
      publicUrl: "https://bots.example.test",
    });
  });

  it("non-admin cannot cancel admin pairing (403)", async () => {
    const route = createPairingAdminRoutes(adminDeps({
      identityKind: () => "perspicax",
      orgAdminCaller: () => false,
      sessions: {
        ...adminDeps().sessions,
        openPairings: () => [{ id: "admin-code", scopes: ["admin"] }],
        cancelPairing: vi.fn(),
      },
    }));
    const call = authedCtx("/api/auth/pairing/admin-code", "DELETE");
    await route(call.context);
    expect(call.sent[0]?.status).toBe(403);
    expect(call.sent[0]?.body).toMatchObject({ code: "target_is_admin" });
  });

  it("cancel missing pairing is 404", async () => {
    const route = createPairingAdminRoutes(adminDeps({
      sessions: { ...adminDeps().sessions, cancelPairing: () => false },
    }));
    const call = authedCtx("/api/auth/pairing/missing", "DELETE");
    await route(call.context);
    expect(call.sent[0]?.status).toBe(404);
  });
});

describe("pairing links without a public URL (upstream 4760)", () => {
  async function opened(headers: Record<string, string>) {
    const route = createPairingAdminRoutes(adminDeps({ publicUrl: () => null }));
    const call = authedCtx("/api/auth/pairing", "POST");
    call.context.req = { headers } as IncomingMessage;
    await route(call.context);
    return call.sent[0]?.body as { url: string | null; inviteUrl: string | null; hint: string | null };
  }

  it("fall back to the session's address on https or a private network only", async () => {
    expect((await opened({ host: "bots.example.test", "x-forwarded-proto": "https" })).url).toBe("https://bots.example.test/pair#code=ABCD-1234-EFGH");
    expect((await opened({ host: "192.168.1.20:8811" })).url).toBe("http://192.168.1.20:8811/pair#code=ABCD-1234-EFGH");
    expect((await opened({ host: "mac.tail0000.ts.net:8811" })).url).toBe("http://mac.tail0000.ts.net:8811/pair#code=ABCD-1234-EFGH");
    // plain http to the open internet would carry the code in clear text
    const open = await opened({ host: "203.0.113.7:8811" });
    expect(open).toMatchObject({ url: null, inviteUrl: null });
    expect(open.hint).toMatch(/SAGAX_PUBLIC_URL/);
  });

  it("reads the address with the one private-network rule", () => {
    expect(linkFallbackOrigin("http://10.0.0.5:8811")).toBe("http://10.0.0.5:8811");
    expect(linkFallbackOrigin("http://nas:8811")).toBe("http://nas:8811");
    expect(linkFallbackOrigin("http://bots.example.test")).toBeNull();
    expect(linkFallbackOrigin("https://bots.example.test")).toBe("https://bots.example.test");
    expect(linkFallbackOrigin("ftp://10.0.0.5")).toBeNull();
    expect(linkFallbackOrigin(null)).toBeNull();
  });
});
