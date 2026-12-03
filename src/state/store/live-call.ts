// A live call's state as the store reads it: the `live.call` frame and the
// `GET /api/live/call` answer. Moved out of model.ts (which re-exports it) to
// keep that file under its size pin (scripts/testing/file-size-ratchet.test.ts).
import type { LiveCallState } from "../../../shared/wire";

/** The call a `live.call` frame (or a `GET /api/live/call` answer) carries,
 * or null for a malformed one, which is ignored. A missing `call` key is
 * malformed, never "the line is free": that reading would drop a running
 * call's bar on a broken frame. */
export function liveCallFromFrame(frame: unknown): { call: LiveCallState | null } | null {
  if (!frame || typeof frame !== "object" || !Object.prototype.hasOwnProperty.call(frame, "call")) return null;
  const call: unknown = Reflect.get(frame, "call");
  if (call === null) return { call: null };
  if (!call || typeof call !== "object") return null;
  const record = call as Record<string, unknown>; // SAFETY: the fields read below are checked before use
  if (typeof record.callId !== "string" || typeof record.botId !== "string" || typeof record.threadId !== "string" || typeof record.status !== "string") {
    return null;
  }
  return { call: call as LiveCallState };
}

let liveCallLookups = 0;
/** The next `GET /api/live/call` lookup's number, in request order (see
 * `liveCallLookupSeq`). Take it when the request leaves. */
export function nextLiveCallLookup(): number {
  liveCallLookups += 1;
  return liveCallLookups;
}
