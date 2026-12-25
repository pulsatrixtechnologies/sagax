// An ordinary room message posted later (#9810).
//
//   POST /api/groups/:id/scheduled-messages { text, at, threadId?, sendId? }
//     -> 202 { ok, id, threadId, at }   (id: the posted line's sendId)
//
// The person may schedule what they may send now: the same posting rule,
// refusals and spending cap as POST /api/groups/:id/messages. Their
// membership is read again when the message is due
// (server/scheduled-sends/scheduled-room-message-service.ts).

import { writtenBy } from "../messages/written-by.ts";
import { parseSendId } from "../messages/send-idempotency.ts";
import { speakerFor } from "../request-speaker.ts";
import { channelViewerId } from "../rooms/channel-visibility.ts";
import { PASS, type RouteHandler } from "../routes/table.ts";
import { misuseRefusal } from "../safety/misuse-guardrails.ts";
import { safetyHttpRefusal } from "../safety/safety-review.ts";
import { createScheduledRoomMessages, type ScheduledRoomDeps } from "../scheduled-sends/scheduled-room-message-service.ts";

export type Host = Record<string, any>;

export function createScheduledRoomMessageRoutes(
  getHost: () => Host,
  deps: ScheduledRoomDeps & { assertSpendCap(): void; desktopManaged: boolean },
): RouteHandler {
  const scheduled = createScheduledRoomMessages(getHost as never, deps);
  scheduled.start();
  return async ({ req, res, path, method, auth, json, readBody }) => {
    const match = method === "POST" ? /^\/api\/groups\/([\w-]+)\/scheduled-messages$/.exec(path) : null;
    if (!match) return PASS;
    const host = getHost();
    const body = await readBody(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) return json(res, 400, { error: "body must be a JSON object" });
    const text = String(body.text ?? "").trim();
    if (!text) return json(res, 400, { error: "text required" });
    const group = host.store.group(match[1]);
    if (!group || group.archivedAt) return json(res, 404, { error: "no such group" });
    if (group.dm || group.peopleDm) return json(res, 400, { error: "only a room message can be scheduled" });
    if (host.IDENTITY.kind === "perspicax" && !host.groupPostAllowed(group, channelViewerId(auth))) {
      return json(res, 403, { error: "you may read this channel, not post in it", code: "read_only" });
    }
    const person = host.groupReaderId(auth);
    if (!person) return json(res, 403, { error: "only a person can schedule a message", code: "no_person" });
    if (body.threadId !== undefined && (typeof body.threadId !== "string" || !/^[\w-]+$/.test(body.threadId))) {
      return json(res, 400, { error: "threadId must be a task id" });
    }
    const threadId: string = body.threadId ?? group.threadId;
    if (!host.store.groupTaskByThread(group.id, threadId)) return json(res, 409, { error: "no such thread in channel" });
    const speaker = speakerFor(auth);
    const actor = host.misuseActor(speaker.origin === "person" ? speaker.principalId : undefined, speaker.origin);
    const misuse = misuseRefusal(text, { ...actor, surface: "message", threadId });
    if (misuse) return json(res, misuse.status, { error: misuse.message, code: misuse.code, ...(misuse.reason ? { reason: misuse.reason } : {}) });
    const safety = safetyHttpRefusal({ text, surface: "message", triage: actor.triage, ...(actor.principalId ? { principalId: actor.principalId } : {}), threadId });
    if (safety) return json(res, safety.status, { error: safety.message, code: safety.code });
    try {
      deps.assertSpendCap();
    } catch (error) {
      return json(res, 409, { error: error instanceof Error ? error.message : String(error), code: "spend_cap" });
    }
    // A line from the local API with no browser behind it stays stamped as one
    // when it is posted, exactly as a send is (routes/groups-http-messages.ts).
    const browserOrigin = typeof req.headers.origin === "string" && req.headers.origin.trim() !== "";
    const via = auth.kind === "loopback" && !deps.desktopManaged && !browserOrigin ? "api" as const : undefined;
    try {
      const saved = scheduled.schedule({
        groupId: group.id, threadId, text, at: body.at as number, sendId: parseSendId(body.sendId as string | undefined),
        author: {
          id: person, session: auth.kind === "session", via, sender: host.messageSender(auth), trigger: host.usageTriggerFor(auth),
          ...(auth.kind === "session" && auth.session.email ? { email: auth.session.email } : {}),
          ...writtenBy(body, req.headers),
        },
      });
      return json(res, 202, { ok: true, threadId, ...saved });
    } catch (error) {
      const status = (error as { status?: unknown }).status;
      if (typeof status !== "number") throw error;
      return json(res, status, { error: (error as Error).message });
    }
  };
}
