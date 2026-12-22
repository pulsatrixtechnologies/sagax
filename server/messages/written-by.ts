import type { Message } from "../store.ts";

/** What a client says of the words it sends: whether the person wrote them and, for a press, the message it was made
 * on. Kept on the line; server/index-leaves/botmailConfined.ts reads both. */
export type WrittenBy = Pick<Message, "typed" | "pressedOn">;

const isId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 200;

/** Read from a send's body. A client that says nothing of the message pressed (an older app) is read without it. */
export function writtenBy(body: Record<string, unknown>): WrittenBy {
  if (typeof body.typed !== "boolean") return {};
  const on = body.pressedOn as { threadId?: unknown; messageId?: unknown } | null | undefined;
  return { typed: body.typed, ...(!body.typed && isId(on?.threadId) && isId(on.messageId) ? { pressedOn: { threadId: on.threadId, messageId: on.messageId } } : {}) };
}

/** What the line of a queued item says: that, and the verdict of a line no gesture of the person queued, set off by a
 * confined turn (botmailConfined.setOff). */
export const queuedLineMarks = (item: WrittenBy & { confined?: true }): Partial<Pick<Message, "typed" | "pressedOn" | "confinedOpening">> =>
  ({ ...writtenOf(item), ...(item.confined ? { confinedOpening: true } : {}) });

/** The same, from a queued item or a turn's options. */
export const writtenOf = ({ typed, pressedOn }: WrittenBy): WrittenBy => ({ ...(typed !== undefined ? { typed } : {}), ...(pressedOn ? { pressedOn } : {}) });
