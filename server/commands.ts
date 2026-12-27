// Idempotent synchronous database writes, currently digests and hook metadata.
//
// A command is `{kind, key}` plus whatever the caller applies. Its receipt
// is written in the same SQLite transaction as the command's own rows, so a
// crash between "applied" and "recorded" cannot happen, and a retry with the
// same (kind, key) — a re-delivered hook, a wake that fired twice, a boot
// drain replaying a queue — returns the first result instead of applying a
// second time. Only synchronous writes to this SQLite database belong in
// `apply`. Files, provider calls, in-memory caches and broadcasts are NOT
// transactional: do replay-safe file preparation before the command and
// publish committed state afterward. A receipt does not make external
// side effects exactly-once.
//
import { commandReceiptsOf, deleteCommandReceipt, purgeCommandReceipts, putCommandReceipt, readCommandReceipt, withCommandReceipt } from "./messages/message-db.ts";

export interface Command {
  /** Stable, dotted name of the mutation: "digest.append", "hook.ingest". */
  kind: string;
  /** Idempotency key within the kind — a turn id, a tool_use_id, a ticket. */
  key: string;
}

export interface CommandReceipt<T = unknown> {
  kind: string;
  key: string;
  at: number;
  result: T;
}

/** Apply `apply` once for this (kind, key) and return its result. A repeat
 * returns the stored result without calling `apply`. Results must be JSON
 * values; `undefined` is stored as `null`. */
export function runCommand<T>(command: Command, apply: () => T, now: () => number = Date.now): T {
  const { result } = withCommandReceipt(
    command.kind,
    command.key,
    () => JSON.stringify(apply() ?? null),
    now(),
  );
  return JSON.parse(result) as T;
}

export function commandReceipt<T = unknown>(kind: string, key: string): CommandReceipt<T> | null {
  const stored = readCommandReceipt(kind, key);
  if (!stored) return null;
  return { kind: stored.kind, key: stored.key, at: stored.at, result: JSON.parse(stored.result) as T };
}

/** Overwrite a receipt (a pending marker, then the final result). Unlike
 * runCommand this is not write-once: use it only for a kind whose receipt
 * moves through states, such as agent.send_prompt. */
export function setCommandReceipt<T>(kind: string, key: string, result: T, now: () => number = Date.now): void {
  putCommandReceipt(kind, key, JSON.stringify(result ?? null), now());
}

export function dropCommandReceipt(kind: string, key: string): void {
  deleteCommandReceipt(kind, key);
}

/** Drop the receipts of `kind` whose key, or stored result, `match` names
 * (an erasure: a conversation deleted, a person erased). How many went. */
export function dropCommandReceiptsWhere(kind: string, match: (key: string, result: unknown) => boolean): number {
  let dropped = 0;
  // #5949: the kind's receipts in one read, not one statement prepared per receipt
  for (const { key, result } of commandReceiptsOf(kind)) {
    if (match(key, JSON.parse(result))) {
      deleteCommandReceipt(kind, key);
      dropped += 1;
    }
  }
  return dropped;
}

/** Drop the receipts of `kind` older than `ttlMs`. Returns how many went. */
export function expireCommandReceipts(kind: string, ttlMs: number, now: () => number = Date.now): number {
  return purgeCommandReceipts(kind, now() - ttlMs);
}

const sendReceiptThread = (result: unknown): string | null => {
  const threadId = (result as { thread_id?: unknown } | null)?.thread_id;
  return typeof threadId === "string" ? threadId : null;
};

/** Erase pending and final send receipts inside the conversation deletion
 * transaction: one thread, or a batch of them in one pass (#5949). With
 * `known` (conversationSendReceipts, read once for a whole bot), only the
 * keys it lists for them go: no read of the kind. */
export function forgetConversationSendReceipts(threadIds: string | ReadonlySet<string>, known?: ReadonlyMap<string, readonly string[]>): number {
  const gone = typeof threadIds === "string" ? new Set([threadIds]) : threadIds;
  if (known) {
    const keys = [...gone].flatMap((threadId) => known.get(threadId) ?? []);
    for (const key of keys) deleteCommandReceipt("agent.send_prompt", key);
    return keys.length;
  }
  return dropCommandReceiptsWhere("agent.send_prompt", (_key, result) => {
    const threadId = sendReceiptThread(result);
    return threadId !== null && gone.has(threadId);
  });
}

/** #5949: the keys of these conversations' send receipts, by conversation, in
 * one read of the kind. A bot's deletion reads them once for all its
 * conversations and each slice drops its own inside its transaction, never
 * a read of every receipt per slice. */
export function conversationSendReceipts(threadIds: ReadonlySet<string>): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const { key, result } of commandReceiptsOf("agent.send_prompt")) {
    const threadId = sendReceiptThread(JSON.parse(result));
    if (threadId !== null && threadIds.has(threadId)) found.set(threadId, [...(found.get(threadId) ?? []), key]);
  }
  return found;
}

export function forgetCallerSendReceipts(person: string, botIds: ReadonlySet<string>): number {
  return dropCommandReceiptsWhere("agent.send_prompt", (key) => {
    // an application's key adds its id to its person's (#9826)
    const caller = key.slice(0, key.indexOf("|")).split("#", 1)[0]!;
    return caller.toLowerCase() === "person:" + person || (caller.startsWith("bot:") && botIds.has(caller.slice(4)));
  });
}
