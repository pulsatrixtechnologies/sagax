// The numbers behind the "My profile" sections (#6132), read only:
//
//   GET /api/me/profile-summary
//     {
//       memory: { notes, proposals, pinned: null },
//       computers: null | { devices: [{ name, kind: "computer" | "phone", lastSeenAt }] }
//     }
//
// It answers for the signed-in person only (a session, or the local operator
// on a loopback request); a service or an unsigned caller is refused. Every
// figure comes from a reader that already exists and is already scoped to
// that person: the team memory the Memory page lists, and the devices list of
// Settings > Computer. Nothing is stored here and nothing is written.
//
// memory.notes counts the accepted entries of this server's own memory that
// the person may list, memory.proposals those waiting for a yes. Notes kept
// in Perspicax are not counted: they are read through the person's own
// Perspicax sign-in, which this route does not open. memory.pinned is always
// null: pins are kept in the app (browser storage), never on the server, so
// the app fills the newest pinned note from its own pins.
//
// computers is null on a server linked to an organization (its computers are
// listed by the admin routes). Without an organization it lists this
// person's computers and paired phones with their name and last seen time,
// never a token, a key, an address or a platform detail.
import type { RequestAuth } from "../auth/request-auth.ts";
import { PASS, type RouteHandler } from "./table.ts";

export const PROFILE_SUMMARY_PATH = "/api/me/profile-summary";

export interface ProfileSummary {
  memory: { notes: number; proposals: number; pinned: null };
  computers: null | { devices: Array<{ name: string; kind: "computer" | "phone"; lastSeenAt: number }> };
}

export interface ProfileSummaryDeps {
  /** True on a server linked to an organization. */
  organization: () => boolean;
  /** The memory entries this caller may list, as the Memory page lists them. */
  memory: (auth: RequestAuth) => Array<{ status: "accepted" | "proposed" }>;
  /** This caller's own computers and phones (the Settings > Computer list). */
  devices: (auth: RequestAuth) => Array<{ name: string; kind: "computer" | "phone"; lastSeenAt: number }>;
}

/** A person: a signed-in session, or the local operator; never a service. */
function isPerson(auth: RequestAuth): boolean {
  return auth.kind === "session" || (auth.kind === "loopback" && auth.trust !== "service" && auth.relay === undefined);
}

export function createProfileSummaryRoutes(deps: ProfileSummaryDeps): RouteHandler {
  return async ({ res, path, method, auth, json }) => {
    if (path !== PROFILE_SUMMARY_PATH) return PASS;
    if (method !== "GET") return json(res, 405, { error: "GET" });
    if (!auth || !isPerson(auth)) return json(res, 403, { error: "Sign in to see your profile summary." });
    res.setHeader("cache-control", "no-store");
    const entries = deps.memory(auth);
    const summary: ProfileSummary = {
      memory: {
        notes: entries.filter((entry) => entry.status === "accepted").length,
        proposals: entries.filter((entry) => entry.status === "proposed").length,
        pinned: null,
      },
      computers: deps.organization()
        ? null
        : { devices: deps.devices(auth).map(({ name, kind, lastSeenAt }) => ({ name, kind, lastSeenAt })) },
    };
    return json(res, 200, summary);
  };
}
