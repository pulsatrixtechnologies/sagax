/** Every argument of a call an engine asks about, whole, kept beside its request.opened and never on it: an event is written
 * to the thread's log and what a card shows of a call is masked and cut. Read once, by the server, when the request is
 * decided (server/workspace/engine-settings-reach.ts); a driver that has none says nothing. */
import { previewIsPartial } from "../tools/tool-summary.ts";

const KEPT = 200;
const told = new Map<string, unknown>();
const keyOf = (threadId: string, requestId: string): string => `${threadId}\0${requestId}`;

/** The arguments a gate tells as text. Undefined when a part was cut or masked: what is left is not what would run. */
export function argumentsFrom(text: unknown): unknown {
  if (typeof text !== "string" || previewIsPartial(text)) return undefined;
  try { const args: unknown = JSON.parse(text); return args !== null && typeof args === "object" ? args : undefined; } catch { return undefined; }
}

/** Called by a driver just before it emits the request. */
export function tellCallArguments(threadId: string, requestId: string, args: unknown): void {
  if (args === undefined || args === null) return;
  told.set(keyOf(threadId, requestId), args);
  if (told.size > KEPT) told.delete(told.keys().next().value!);
}

/** Undefined: the engine did not say them. */
export function takeCallArguments(threadId: string, requestId: string | undefined): unknown {
  if (requestId === undefined) return undefined;
  const key = keyOf(threadId, requestId);
  const args = told.get(key);
  told.delete(key);
  return args;
}
