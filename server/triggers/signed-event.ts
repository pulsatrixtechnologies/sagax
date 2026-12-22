// A signed JSON event on `/hooks/<endpointId>`. The bearer token stays
// required; the signature comes on top of it and uses the token as its key,
// so there is no second secret to store. Same scheme as the events Sagax
// sends (server/bot-events/bot-event-subscriptions.ts): `X-Sagax-Timestamp`
// (epoch seconds) and `X-Sagax-Signature: v1=<HMAC-SHA256 of "timestamp.body">`.
//
// The event's identity is the `id` inside the signed body, never a header:
// a retry signed again later is still the same event.
import { z } from "zod";

import { signBotEvent } from "../bot-events/bot-event-subscriptions.ts";
import type { JsonValue } from "../schema.ts";
import { safeEqual, type VerifyResult } from "./trigger-sources.ts";

export const SIGNED_EVENT_WINDOW_SECONDS = 300;

export interface EventSignature {
  timestamp: string;
  signature: string;
}

/** The signature a request carries, or null for an unsigned call. Half a
 * signature is a signed request that will not verify, never an unsigned one. */
export function eventSignature(headers: Record<string, string | string[] | undefined>): EventSignature | null {
  const timestamp = headers["x-sagax-timestamp"];
  const signature = headers["x-sagax-signature"];
  if (timestamp === undefined && signature === undefined) return null;
  return { timestamp: String(timestamp ?? ""), signature: String(signature ?? "") };
}

export function verifySignedEvent(token: string, signed: EventSignature, rawBody: string, now: number): VerifyResult {
  const { timestamp, signature } = signed;
  if (!timestamp || !signature) return { ok: false, reason: "Missing X-Sagax-Timestamp or X-Sagax-Signature" };
  if (!/^\d{1,12}$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > SIGNED_EVENT_WINDOW_SECONDS) {
    return { ok: false, reason: "Timestamp outside the replay window", replay: true };
  }
  return safeEqual(signature, signBotEvent(token, timestamp, rawBody))
    ? { ok: true }
    : { ok: false, reason: "Signature does not match" };
}

// 200: what the delivery history keeps. A longer id would be cut there, and
// two events could then read as one. Measured with `length` like that cut:
// zod's `max` counts an emoji once where `length` counts two.
const signedEventSchema = z.object({ id: z.string().trim().min(1).refine((id) => id.length <= 200) });

export function signedEventId(payload: JsonValue): string {
  const parsed = signedEventSchema.safeParse(payload);
  if (parsed.success) return parsed.data.id;
  throw Object.assign(new Error('A signed event needs a JSON body with an "id" of 1 to 200 characters'), { status: 400 });
}
