// A turn handle (send_prompt, send_to_bot, await_turn): its signed claims,
// its lifetime and its check. Moved from server/agent-api.ts, which re-exports
// it; the refusals of a bad handle stay there (badHandleRefusal).
import { createHmac, timingSafeEqual } from "node:crypto";

/** How long a turn handle stays valid. */
export const HANDLE_TTL_MS = 7 * 24 * 3_600_000;

export const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");
export const unb64 = (text: string) => Buffer.from(text, "base64url").toString("utf8");

/** The claims inside a turn handle. Decision (audit 2026-10-29, B8): the
 * handle is opaque by contract. It is HMAC signed (never forged) and stays
 * base64url readable, because nothing in it is secret (the agent, the
 * conversation, the caller's own key) and a readable body costs nothing; but
 * its layout is not an interface and may change. Every value a caller needs
 * comes back as a result field: agent_id, thread_id and expires_at. */
export interface HandleBody {
  /** agent id */
  a: string;
  /** conversation */
  t: string;
  /** the prompt it waits: its message id, a queued send's queue id or a
   * delegation's id (#6089); null in an older bot handle and a send that
   * answered no id */
  m: string | null;
  /** issued at (ms): a queued prompt's turn is what follows it */
  i: number;
  /** caller key: a handle answers only the caller it was given to */
  c: string;
}

export function signHandle(secret: Buffer, body: HandleBody): string {
  const payload = b64(JSON.stringify(body));
  const mac = createHmac("sha256", secret).update(payload).digest("base64url").slice(0, 32);
  return `turn_${payload}.${mac}`;
}

/** The same handle send_prompt returns, for a one-way send_to_bot: messageId
 * is the delegation's id, which its request line carries once its turn starts
 * (#6089). */
export function signTurnHandle(secret: Buffer, input: {
  agentId: string;
  threadId: string;
  messageId: string | null;
  issuedAt: number;
  callerId: string;
  callerKind: "bot" | "person";
}): string {
  return signHandle(secret, {
    a: input.agentId,
    t: input.threadId,
    m: input.messageId,
    i: input.issuedAt,
    c: `${input.callerKind}:${input.callerId}`,
  });
}

export type VerifyHandleResult =
  | { ok: true; body: HandleBody }
  /** age: the signature held, so the body is authentic and comes back. */
  | { ok: false; reason: "age"; body: HandleBody }
  | { ok: false; reason: "signature" | "format" };

/** When a handle stops being valid (ms since the epoch). */
export const handleExpiresAt = (issuedAt: number): number => issuedAt + HANDLE_TTL_MS;

/** The lifetime fields every answer that carries a handle publishes (#1896):
 * `expires_at` (unix ms, the contract since 0.8.24), the same instant as an
 * ISO 8601 string, and the handle's whole lifetime in ms. */
export function handleLifetime(issuedAt: number): { expires_at: number; expires_at_iso: string; ttl_ms: number } {
  const expiresAt = handleExpiresAt(issuedAt);
  return { expires_at: expiresAt, expires_at_iso: new Date(expiresAt).toISOString(), ttl_ms: HANDLE_TTL_MS };
}

export function verifyHandle(secret: Buffer, handle: string, now: number): VerifyHandleResult {
  if (typeof handle !== "string" || !handle.startsWith("turn_") || handle.length > 1_200) {
    return { ok: false, reason: "format" };
  }
  const [payload, mac] = handle.slice(5).split(".");
  if (!payload || !mac) return { ok: false, reason: "format" };
  const expected = createHmac("sha256", secret).update(payload).digest("base64url").slice(0, 32);
  const given = Buffer.from(mac);
  if (given.length !== expected.length || !timingSafeEqual(given, Buffer.from(expected))) {
    return { ok: false, reason: "signature" };
  }
  try {
    const body = JSON.parse(unb64(payload)) as HandleBody;
    if (typeof body.a !== "string" || typeof body.t !== "string" || typeof body.i !== "number" || typeof body.c !== "string") {
      return { ok: false, reason: "format" };
    }
    if (now - body.i > HANDLE_TTL_MS) return { ok: false, reason: "age", body };
    return { ok: true, body };
  } catch {
    return { ok: false, reason: "format" };
  }
}
