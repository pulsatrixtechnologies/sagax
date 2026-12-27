// A person's own iCloud calendar account (#9803, server/calendar/icloud-connection.ts).
//
//   GET    /api/me/icloud-calendar              { connected: false } | { connected: true, appleId, connectedAt }
//   DELETE /api/me/icloud-calendar              revoke it, the caller's own only
//   PUT    /api/me/icloud-calendar/credentials  { appleId, password }: checked with iCloud, then saved
//
// The person is the request's own, never an id from it. No admin right. The
// password is in no answer.
import { z } from "zod";

import type { RequestAuth } from "../auth/request-auth.ts";
import type { IcloudCalendars } from "../calendar/icloud-connection.ts";
import { PersonConnectionsError } from "../people/person-connections.ts";
import { PASS, type RouteHandler } from "./table.ts";

export interface IcloudCalendarRouteDeps {
  calendars: IcloudCalendars;
  /** The person this request is for, or null when it names nobody. */
  person(auth: RequestAuth): string | null;
}

// A colon would end the user name in the Basic header.
const bodySchema = z.object({
  appleId: z.string().trim().min(1).max(320).regex(/^[^\p{Cc}\s:]+$/u),
  password: z.string().trim().min(1).max(256).regex(/^\P{Cc}+$/u),
}).strict();

export function createIcloudCalendarRoutes(deps: IcloudCalendarRouteDeps): RouteHandler {
  return async ({ req, res, path, method, auth, json, readBody }) => {
    if (path !== "/api/me/icloud-calendar" && path !== "/api/me/icloud-calendar/credentials") return PASS;
    res.setHeader("cache-control", "private, no-store");
    const person = deps.person(auth)?.trim().toLowerCase();
    if (!person) return json(res, 403, { error: "An iCloud calendar belongs to one person: sign in first.", code: "person_required" });
    try {
      if (method === "GET" && path === "/api/me/icloud-calendar") return json(res, 200, deps.calendars.status(person));
      if (method === "DELETE" && path === "/api/me/icloud-calendar") return json(res, 200, deps.calendars.disconnect(person));
      if (method === "PUT" && path === "/api/me/icloud-calendar/credentials") {
        const body = bodySchema.safeParse(await readBody(req).catch(() => null));
        if (!body.success) return json(res, 400, { error: "Send { appleId, password }, each on one line.", code: "invalid_body" });
        return json(res, 200, await deps.calendars.connect(person, body.data));
      }
      return json(res, 405, { error: "method not allowed" });
    } catch (error) {
      if (error instanceof PersonConnectionsError) return json(res, error.status, { error: error.message, code: error.code });
      throw error;
    }
  };
}
