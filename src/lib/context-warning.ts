import type { Message } from "@/state/store";

/** Keep the context indicator visible at this percentage even when hidden in settings. */
export const CONTEXT_WARNING_PERCENT = 80;

/** Whether the thread was compacted after its last reading: a compaction
 * record newer than the last reply. Until the next turn reports a new
 * figure, the old one describes the context before the summary. */
export function compactedSinceReading(messages: readonly Pick<Message, "role" | "kind">[]): boolean {
  const compaction = messages.findLastIndex((message) => message.kind === "compaction");
  if (compaction < 0) return false;
  const reply = messages.findLastIndex((message) => message.role === "bot" && message.kind === "text");
  return compaction > reply;
}
