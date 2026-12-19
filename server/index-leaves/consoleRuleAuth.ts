// consoleRuleAuth. Pure move from server/index.ts.
import type { RequestAuth } from "../auth/request-auth.ts";
import type { Scope } from "../auth/sessions.ts";
import type { OrgAdminViewer } from "../org/org-admin-types.ts";

/** A session-shaped auth for the console person so saveOwnerRuleFromCard
 * sees the same principal as the assertion (never persisted). */
export function consoleRuleAuth(viewer: OrgAdminViewer): RequestAuth {
  const scopes = (viewer.orgAdmin ? ["admin", "client"] : ["client"]) as Scope[];
  return {
    kind: "session",
    via: "bearer",
    scopes,
    session: {
      id: "console",
      tokenHash: "0".repeat(64),
      label: `${viewer.name} (console)`,
      scopes: [...scopes],
      createdAt: 0,
      lastSeenAt: 0,
      expiresAt: Number.MAX_SAFE_INTEGER,
      principalId: viewer.principalId,
    },
  };
}
