import { publicEnvironmentDescriptor } from "../environment.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import type { RequestAuth } from "../auth/request-auth.ts";
import {
  createHealthPublicRoutes,
  createUnauthHealthBrandRoutes,
  type HealthPublicRouteDeps,
  type UnauthHealthBrandRouteDeps,
} from "./health-public.ts";
import { PASS, type PreAuthRouteContext } from "./table.ts";

const auth = { kind: "loopback", trust: "owner", scopes: ["admin"] } as unknown as RequestAuth;

const healthzOk = { ok: true, app: "openmausbot", product: "sagax" };
const healthzUnready = { ok: false, shuttingDown: true, app: "openmausbot", product: "sagax" };
const environment = { environmentId: "env-1", label: "test" };
const brand = { brand: { name: "Sagax" }, source: "default", file: "/tmp/brand.json" };
const identity = { app: "openmausbot", product: "sagax", version: "0.8.45-test" } as const;

function publicDeps(over: Partial<HealthPublicRouteDeps> = {}): HealthPublicRouteDeps {
  return {
    isShuttingDown: () => false,
    healthzBody: () => healthzOk,
    healthzUnreadyBody: () => healthzUnready,
    environmentPaths: ["/.well-known/sagax/environment", "/.well-known/openmausbot/environment"],
    environmentDescriptor: () => environment,
    ...over,
  };
}

function unauthDeps(over: Partial<UnauthHealthBrandRouteDeps> = {}): UnauthHealthBrandRouteDeps {
  return {
    isShuttingDown: () => false,
    healthzUnreadyBody: () => healthzUnready,
    readiness: () => null,
    isBusy: () => false,
    healthIdentity: identity,
    loadBrand: () => brand,
    ...over,
  };
}

function ctx(path: string, method = "GET", caller: RequestAuth | null = null) {
  const sent: Array<{ status: number; body: unknown }> = [];
  const context = {
    req: {} as IncomingMessage,
    res: {} as ServerResponse,
    url: new URL(`http://x${path}`),
    path,
    method,
    auth: caller,
    json: ((_res: unknown, status: number, payload: unknown) => { sent.push({ status, body: payload }); }) as PreAuthRouteContext["json"],
    readBody: (async () => null) as PreAuthRouteContext["readBody"],
  } satisfies PreAuthRouteContext;
  return { context, sent };
}

describe("createHealthPublicRoutes", () => {
  it("passes foreign paths", async () => {
    const route = createHealthPublicRoutes(publicDeps());
    expect(await route(ctx("/api/health").context)).toBe(PASS);
    expect(await route(ctx("/api/brand").context)).toBe(PASS);
    expect(await route(ctx("/healthz", "POST").context)).toBe(PASS);
    expect(await route(ctx("/.well-known/other").context)).toBe(PASS);
  });

  it("answers /healthz with 200 when ready", async () => {
    const route = createHealthPublicRoutes(publicDeps());
    const call = ctx("/healthz");
    await route(call.context);
    expect(call.sent[0]).toEqual({ status: 200, body: healthzOk });
  });

  it("answers /healthz with 503 while shutting down", async () => {
    const route = createHealthPublicRoutes(publicDeps({ isShuttingDown: () => true }));
    const call = ctx("/healthz");
    await route(call.context);
    expect(call.sent[0]).toEqual({ status: 503, body: healthzUnready });
  });

  it("answers environment paths with the descriptor", async () => {
    const route = createHealthPublicRoutes(publicDeps());
    for (const path of ["/.well-known/sagax/environment", "/.well-known/openmausbot/environment"]) {
      const call = ctx(path);
      await route(call.context);
      expect(call.sent[0]).toEqual({ status: 200, body: environment });
    }
  });
});

describe("createUnauthHealthBrandRoutes", () => {
  it("passes foreign paths", async () => {
    const route = createUnauthHealthBrandRoutes(unauthDeps());
    expect(await route(ctx("/healthz").context)).toBe(PASS);
    expect(await route(ctx("/api/routines").context)).toBe(PASS);
    expect(await route(ctx("/api/health", "POST").context)).toBe(PASS);
  });

  it("answers /api/health without auth with the identity and Sagax version (#1996)", async () => {
    const route = createUnauthHealthBrandRoutes(unauthDeps());
    const call = ctx("/api/health");
    await route(call.context);
    expect(call.sent[0]).toEqual({ status: 200, body: { ...identity } });
  });

  it("passes /api/health when auth is present", async () => {
    const route = createUnauthHealthBrandRoutes(unauthDeps());
    expect(await route(ctx("/api/health", "GET", auth).context)).toBe(PASS);
  });

  it("answers /api/health with 503 while shutting down without auth", async () => {
    const route = createUnauthHealthBrandRoutes(unauthDeps({ isShuttingDown: () => true }));
    const call = ctx("/api/health");
    await route(call.context);
    expect(call.sent[0]).toEqual({ status: 503, body: healthzUnready });
  });

  it("answers /api/brand without auth", async () => {
    const route = createUnauthHealthBrandRoutes(unauthDeps());
    const call = ctx("/api/brand");
    await route(call.context);
    expect(call.sent[0]).toEqual({ status: 200, body: brand });
  });

  it("passes /api/brand when auth is present", async () => {
    const route = createUnauthHealthBrandRoutes(unauthDeps());
    expect(await route(ctx("/api/brand", "GET", auth).context)).toBe(PASS);
  });
});

it("keeps machine details out of the descriptor used by sign-in", async () => {
  for (const key of ["SAGAX_ENVIRONMENT_LABEL", "SAGAX_ORG_NAME", "SAGAX_PUBLIC_URL"]) vi.stubEnv(key, "");
  try {
    const call = ctx("/.well-known/sagax/environment");
    await createHealthPublicRoutes(publicDeps({
      environmentDescriptor: () => publicEnvironmentDescriptor({ environmentId: "demo", desktopManaged: false }),
    }))(call.context);
    const body = call.sent[0]?.body as { label: string; platform: string };
    expect(body.label === "Sagax" && body.platform === "server").toBe(true);
  } finally {
    vi.unstubAllEnvs();
  }
});

describe("local update probe", () => {
  it("fails closed when the local database or write probe fails", async () => {
    const call = ctx("/api/ready", "GET", auth);
    await createUnauthHealthBrandRoutes(unauthDeps())(call.context);
    expect(call.sent[0]?.status).toBe(503);
  });

  it.each([true, false])("returns only the busy flag (%s)", async (busy) => {
    const call = ctx("/api/busy", "GET", auth);
    await createUnauthHealthBrandRoutes(unauthDeps({ isBusy: () => busy }))(call.context);
    expect(call.sent).toEqual([{ status: 200, body: { busy } }]);
  });

  it("skips strangers and writes and defers during shutdown", async () => {
    const route = createUnauthHealthBrandRoutes(unauthDeps({ isShuttingDown: () => true }));
    expect(await route(ctx("/api/busy").context)).toBe(PASS);
    expect(await route(ctx("/api/busy", "POST", auth).context)).toBe(PASS);
    const call = ctx("/api/busy", "GET", auth);
    await route(call.context);
    expect(call.sent[0]?.status).toBe(503);
  });

  it("counts a failed canary and stays quiet while maintenance runs or the server is not packaged", async () => {
    vi.resetModules();
    vi.stubEnv("COMPANION_DATA", "");
    try {
      const { supervisorProbeDeps: fresh } = await import("./health-public.ts");
      const probe = vi.fn();
      expect(fresh(() => false, () => true, probe).readiness()).toBeNull();
      expect(probe).not.toHaveBeenCalled();
      vi.stubEnv("COMPANION_DATA", "/var/data");
      const duringMaintenance = fresh(() => true, () => true, probe);
      expect(duringMaintenance.readiness()).toBeNull();
      expect(duringMaintenance.isBusy()).toBe(true);
      expect(probe).not.toHaveBeenCalled();
      probe.mockImplementation(() => { throw new Error("disk"); });
      const live = fresh(() => false, () => false, probe);
      expect(live.readiness()).toBeNull();
      expect(live.isBusy()).toBe(true);
      probe.mockImplementation(() => undefined);
      expect(live.readiness()).toEqual({ database: "ok", write_ok: true, journal_failed_writes: 1 });
      expect(fresh(() => false, () => true, probe).isBusy()).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
