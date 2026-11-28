// GET /api/me/credential-serves: which credential form serves which aspect
// for the signed-in person (#5180). Reuses resolver verdicts; never a secret.
import type { RequestAuth } from "../auth/request-auth.ts";
import type { CredentialServesView } from "../../shared/credential-serves.ts";
import { PASS, type RouteHandler } from "./table.ts";

export const CREDENTIAL_SERVES_PATH = "/api/me/credential-serves";

export function createCredentialServesRoutes(deps: {
  build(auth: RequestAuth): Promise<CredentialServesView>;
}): RouteHandler {
  return async ({ res, path, method, auth, json }) => {
    if (path !== CREDENTIAL_SERVES_PATH || method !== "GET") return PASS;
    res.setHeader("cache-control", "no-store");
    if (!auth) return json(res, 401, { error: "Sign in to see which credentials serve each use." });
    const view = await deps.build(auth);
    return json(res, 200, view);
  };
}
