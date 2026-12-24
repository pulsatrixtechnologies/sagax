// Pre-auth health probes (#1388 wave 4): /healthz and environment before
// resolveRequestAuth; unauthenticated /api/health and /api/brand after
// resolve so a signed-in caller falls through to the post-gate handlers.
import { PASS, type PreAuthRouteHandler } from "./table.ts";

export interface HealthPublicRouteDeps {
  isShuttingDown(): boolean;
  healthzBody(): unknown;
  healthzUnreadyBody(): unknown;
  environmentPaths: readonly string[];
  environmentDescriptor(): unknown;
}

export interface UnauthHealthBrandRouteDeps {
  readiness(): { database: "ok"; write_ok: true; journal_failed_writes: number } | null;
  isBusy(): boolean;
  isShuttingDown(): boolean;
  healthzUnreadyBody(): unknown;
  /** Spread into the stranger /api/health body (app + product + version).
   * #1996: version is the Sagax release people know (forkVersion). */
  healthIdentity: { readonly app: string; readonly product: string; readonly version: string };
  /** The brand as the page reads it (server/brand.ts brandForPage). */
  loadBrand(): unknown;
}

/** GET /healthz and GET environment paths. Wire into PRE_AUTH_ROUTES. */
export function createHealthPublicRoutes(deps: HealthPublicRouteDeps): PreAuthRouteHandler {
  return async ({ res, path, method, json }) => {
    if (method === "GET" && path === "/healthz") {
      if (deps.isShuttingDown()) return json(res, 503, deps.healthzUnreadyBody());
      return json(res, 200, deps.healthzBody());
    }
    if (method === "GET" && deps.environmentPaths.includes(path)) {
      return json(res, 200, deps.environmentDescriptor());
    }
    return PASS;
  };
}

/** GET /api/health and GET /api/brand when auth is null. Wire into
 * PRE_AUTH_AFTER_RESOLVE so authenticated callers reach post-gate handlers. */
export function createUnauthHealthBrandRoutes(deps: UnauthHealthBrandRouteDeps): PreAuthRouteHandler {
  return async ({ res, path, method, auth, json }) => {
    if (method === "GET" && path === "/api/ready" && auth?.kind === "loopback") {
      const status = deps.isShuttingDown() ? null : deps.readiness();
      return status ? json(res, 200, status) : json(res, 503, { ok: false });
    }
    if (method === "GET" && path === "/api/busy" && auth?.kind === "loopback") {
      if (deps.isShuttingDown()) return json(res, 503, deps.healthzUnreadyBody());
      return json(res, 200, { busy: deps.isBusy() });
    }
    if (method === "GET" && path === "/api/health" && !auth) {
      if (deps.isShuttingDown()) return json(res, 503, deps.healthzUnreadyBody());
      return json(res, 200, { ...deps.healthIdentity });
    }
    if (method === "GET" && path === "/api/brand" && !auth) {
      return json(res, 200, await deps.loadBrand());
    }
    return PASS;
  };
}

let failedProbeWrites = 0;

/** Readiness and idle for the packaged server. A failed canary stays in the count and the probe answers unready. */
export function supervisorProbeDeps(
  maintenanceActive: () => boolean,
  idle: () => boolean,
  probe: () => void,
): Pick<UnauthHealthBrandRouteDeps, "readiness" | "isBusy"> {
  return {
    readiness: () => {
      if (maintenanceActive() || !process.env.COMPANION_DATA) return null;
      try {
        probe();
        return { database: "ok", write_ok: true, journal_failed_writes: failedProbeWrites };
      } catch {
        failedProbeWrites++;
        return null;
      }
    },
    isBusy: () => maintenanceActive() || !idle(),
  };
}
