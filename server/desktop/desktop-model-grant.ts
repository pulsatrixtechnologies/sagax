// Per-turn grant for the desktop-model proxy. The inject base URL is shared
// by every harness, so the person cannot be encoded in it. The grant rides
// in the API key for this turn only. This module does not import local-inject.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import type { DeviceAskContext } from "./desktop-bridge.ts";

const TTL_MS = 6 * 60 * 60 * 1000;
const CAP = 4_000;

const store = new AsyncLocalStorage<{ person: string; token: string; botOwner?: string }>();
const grants = new Map<string, { person: string; expires: number; ttl: number; desktopId?: string; context?: DeviceAskContext }>();

/** Expired grants go first; only then the least recently used live ones, so
 * a grant still in use (a long local turn, a call's voice) is the last to go. */
function prune(now: number): void {
  if (grants.size < CAP) return;
  for (const [token, row] of grants) if (row.expires <= now) grants.delete(token);
  for (const token of grants.keys()) {
    if (grants.size < CAP) break;
    grants.delete(token);
  }
}

type TurnContext = DeviceAskContext & { botOwner?: string };
type DeviceAskTurn = { answers: Map<string, Promise<boolean>>; payingOwner: string | null };
const deviceAskTurns = new Map<string, DeviceAskTurn>();
const turnKey = (botId: string, threadId: string) => `${botId}\u0000${threadId}`;

/** A bot's requests share one answer per computer for the turn, whatever
 * they ask for (chat, image, voice, transcription). Start with fresh answers
 * and the owner, if any, who has agreed to pay for this speaker's turn.
 * `botOwner`: whose bot runs the turn, whoever speaks. */
export function beginDeviceAskTurn(botId: string, threadId: string, payingOwner: string | null = null, botOwner?: string): TurnContext {
  const key = turnKey(botId, threadId);
  deviceAskTurns.delete(key);
  deviceAskTurns.set(key, { answers: new Map(), payingOwner });
  for (const old of deviceAskTurns.keys()) {
    if (deviceAskTurns.size <= CAP) break;
    deviceAskTurns.delete(old);
  }
  return { botId, threadId, ...(botOwner ? { botOwner } : {}) };
}

/** A meeting keeps its own answers. Other requests use the current turn's
 * answers, unless the requester is the owner paying for someone else's turn
 * (D-20261203-022). The proxy has already checked whose computer may serve. */
export function deviceAskContext(context: DeviceAskContext | undefined, person: string): DeviceAskContext | undefined {
  if (!context || context.answers) return context;
  const { botId, threadId } = context;
  const key = turnKey(botId, threadId);
  if (!deviceAskTurns.has(key)) beginDeviceAskTurn(botId, threadId);
  const turn = deviceAskTurns.get(key)!;
  if (turn.payingOwner === person) return undefined;
  return { botId, threadId, answers: turn.answers };
}

/** Run `fn` as `person`. A missing person runs with no grant. A bot's
 * `context` names the turn its requests belong to (`deviceAskContext`).
 * `desktopId`: the computer a media grant is issued for; the proxy serves it
 * only on that computer's owner's endpoints. `ttlMs`: a turn's grant lasts
 * its hours; a media request's lasts minutes. */
export function withDesktopModelPerson<T>(person: string | null | undefined, fn: () => T, desktopId?: string, context?: TurnContext, ttlMs = TTL_MS): T {
  const key = person?.trim().toLowerCase();
  if (!key) return fn();
  const now = Date.now();
  prune(now);
  const token = randomBytes(32).toString("hex");
  grants.set(token, { person: key, expires: now + ttlMs, ttl: ttlMs, desktopId, ...(context ? { context: { botId: context.botId, threadId: context.threadId, ...(context.answers ? { answers: context.answers } : {}) } } : {}) });
  return store.run({ person: key, token, botOwner: context?.botOwner?.trim().toLowerCase() }, fn);
}

/** The person this work runs as (lowercase), or undefined outside a turn. */
export function desktopModelCaller(): string | undefined {
  return store.getStore()?.person;
}

/** The owner of the bot this turn runs on (lowercase). It opens no proxy: the
 * grant stays the person's. */
export function desktopModelBotOwner(): string | undefined {
  return store.getStore()?.botOwner;
}

/** The API key the harness should send to the loopback proxy, or "desktop" when this turn has no grant. */
export function desktopModelApiKey(): string {
  return store.getStore()?.token ?? "desktop";
}

/** Person bound to a bearer or x-api-key token. Unknown and expired tokens
 * are refused. A grant in use gets its time again and moves to the back of
 * the eviction order. */
export function desktopModelGrant(token: string | undefined) {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const row = grants.get(token);
  const now = Date.now();
  if (!row || row.expires <= now) {
    if (row) grants.delete(token);
    return null;
  }
  row.expires = Math.max(row.expires, now + row.ttl);
  grants.delete(token);
  grants.set(token, row);
  return row;
}

export function personForDesktopGrant(token: string | undefined): string | null {
  return desktopModelGrant(token)?.person ?? null;
}
