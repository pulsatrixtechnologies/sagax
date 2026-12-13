// Live calls (GPT-Live as the voice, the bot as the brain). The call itself
// runs in LiveCallController; these routes start it, end it, report it and
// change its non-secret settings. The OpenAI key is never read or written
// here. All are admin-scoped by default in server/auth/request-auth.ts; the
// companion allows the first four for the phone apps (companion/src/routes.ts).
// The fifth, device-revoked, is the companion's own notice that it unpaired a
// phone; a phone can never send it (companion/src/routes.ts COMPANION_NOTICES).
// A start without a key is refused with 409 `needsKey`, for every client:
// the phones' starts come through here too. No plan is ever asked for.
// #5147: a call's state answers its people only (the person on the call and
// the person whose bot it is): another person reads no running call, and a
// start refused because a call runs does not name that call.
import type { IncomingMessage } from "node:http";
import { z } from "zod";
import type { LiveSettings } from "../../shared/wire.ts";
import { LiveSessionError, MAX_SDP_BYTES } from "../voice/live-call.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { LiveCallBusyError, liveCallHeardBy, type LiveCallController } from "../voice/live-call-controller.ts";
import { PASS, type RouteContext, type RouteHandler } from "./table.ts";

export interface LiveRouteDeps {
  /** Off (the Sagax default): every /api/live route answers 404. */
  enabled(): boolean;
  calls: Pick<LiveCallController, "start" | "end" | "current" | "deviceRevoked">;
  /** The bot and chat a call goes to; no threadId means the bot's current chat. Null when either is unknown. */
  resolveTarget(botId: string, threadId: string | undefined): { botId: string; botName: string; threadId: string } | null;
  settings(): LiveSettings;
  /** #5147: the person behind a request, as a call's audience names them (a principal id). */
  person(auth: RequestAuth): string;
  saveSettings(patch: { voice?: string; readTypedReplies?: boolean; idleMinutes?: number }): Promise<LiveSettings>;
}

const id = z.string().regex(/^[\w-]{1,120}$/);
const sessionBody = z.object({
  botId: id,
  threadId: id.optional(),
  resumeVoice: z.string().regex(/^[a-z]{2,40}$/).optional(),
  // Not trimmed: the SDP offer goes to OpenAI byte for byte.
  sdp: z.string().min(1).refine((sdp) => Buffer.byteLength(sdp) <= MAX_SDP_BYTES),
  client: z.enum(["desktop", "web", "ios", "android"]),
}).strict();
const endBody = z.object({ callId: z.string().min(1).max(120) }).strict();
// Strict, so `key` (or anything else) is refused rather than ignored: the key
// is saved through the desktop's credential store or PUT /api/config, never here.
const settingsBody = z.object({
  voice: z.string().trim().max(40).regex(/^[a-z]*$/).optional(),
  readTypedReplies: z.boolean().optional(),
  idleMinutes: z.number().int().min(1).max(60).optional(),
}).strict();

const DEVICE_ID = /^[\w-]{1,128}$/;

/** The paired phone the companion vouched for, or undefined. The companion
 * sends its own id for the phone that authenticated (never one the phone
 * chose); in the desktop app the harness has already checked the companion's
 * private token before this runs (server/auth/request-auth.ts). */
function companionDevice(req: IncomingMessage): string | undefined {
  if (req.headers["x-openmausbot-companion"] !== "1") return undefined;
  const device = req.headers["x-openmausbot-companion-device"];
  return typeof device === "string" && DEVICE_ID.test(device) ? device : undefined;
}

/** The parsed JSON body, or undefined when it is not JSON (the schema then refuses it). */
async function bodyOf(req: IncomingMessage, readBody: RouteContext["readBody"]): Promise<unknown> {
  try {
    return await readBody(req);
  } catch {
    return undefined;
  }
}

export function createLiveRoutes(deps: LiveRouteDeps): RouteHandler {
  return async ({ req, res, path, method, auth, json, readBody }) => {
    if (method === "GET" && path === "/api/live/call" && !deps.enabled()) return json(res, 200, { call: null });
    // #3043 (QA 2026-11-08): with Live calls off, the app's load-time lookup
    // of the running call (above) reads "no call" quietly, no 404 in the console.
    if (!path.startsWith("/api/live/")) return PASS;
    // Sagax: Live calls are off unless the server opted in (SAGAX_LIVE_CALLS=1).
    if (!deps.enabled()) return json(res, 404, { error: "Live calls are not available on this server." });

    if (method === "POST" && path === "/api/live/session") {
      const parsed = sessionBody.safeParse(await bodyOf(req, readBody));
      if (!parsed.success) return json(res, 400, { error: "The call request was not valid." });
      const target = deps.resolveTarget(parsed.data.botId, parsed.data.threadId);
      if (!target) return json(res, 404, { error: "That bot or chat does not exist." });
      try {
        // A phone's call is bound to the phone, so unpairing it ends the call.
        const device = companionDevice(req);
        const { call, sdp } = await deps.calls.start({ auth, ...(device ? { device } : {}), ...target, ...(parsed.data.resumeVoice ? { resumeVoice: parsed.data.resumeVoice } : {}), client: parsed.data.client, sdp: parsed.data.sdp });
        return json(res, 201, { call, transport: { type: "webrtc", sdp } });
      } catch (error) {
        // #5147: the running call is named to its own people only
        if (error instanceof LiveCallBusyError) return json(res, 409, { error: error.message, ...(liveCallHeardBy(error.audience, deps.person(auth)) ? { activeCall: error.call } : {}) });
        if (error instanceof LiveSessionError) {
          // The one 409 a session refuses with is a missing key. A refusal a
          // new call cannot change (a spent balance) says so: the app shows
          // the line with no "Try again" under it.
          if (error.status === 409) return json(res, 409, { error: error.message, needsKey: true });
          return json(res, error.status, { error: error.message, ...(error.retryable ? {} : { code: error.code, retryable: false }) });
        }
        throw error;
      }
    }

    if (method === "POST" && path === "/api/live/call/end") {
      const parsed = endBody.safeParse(await bodyOf(req, readBody));
      if (!parsed.success) return json(res, 400, { error: "The request was not valid." });
      const call = await deps.calls.end(parsed.data.callId);
      return call ? json(res, 200, { call }) : json(res, 404, { error: "That call is not running." });
    }

    if (method === "GET" && path === "/api/live/call") return json(res, 200, { call: deps.calls.current(deps.person(auth)) });

    // The companion unpaired a phone: end the call that phone holds, if any.
    if (method === "POST" && path === "/api/live/device-revoked") {
      if (req.headers["x-openmausbot-companion"] !== "1") return json(res, 403, { error: "Only the phone companion can report an unpaired phone." });
      const device = companionDevice(req);
      if (!device) return json(res, 400, { error: "The unpaired phone was not named." });
      return json(res, 200, { call: deps.calls.deviceRevoked(device) });
    }

    if (method === "PATCH" && path === "/api/live/settings") {
      const parsed = settingsBody.safeParse(await bodyOf(req, readBody));
      if (!parsed.success) {
        return json(res, 400, { error: "Those Live settings are not valid." });
      }
      // as PUT /api/config: an empty patch is not saved (or broadcast)
      if (!Object.keys(parsed.data).length) return json(res, 400, { error: "nothing to save" });
      return json(res, 200, { live: await deps.saveSettings(parsed.data) });
    }

    return PASS;
  };
}
