// The words a reply had written when the person stopped it (#10178): an
// interrupted turn never delivers its final assistant item, so the text
// streamed so far used to vanish at the stop — and after a reload, since
// nothing was ever stored. The bus feeds this buffer with the same
// assistant text deltas the live bubble draws; the person's Stop takes it
// once and lands it in the conversation as the reply itself. Reasoning text
// is never kept, and the finished words are the item's own, so a reply that
// completes is never kept twice.
import type { RuntimeEvent } from "../contracts.ts";

/** The most text kept for one thread; a reply longer than this keeps its tail. */
export const KEPT_LIVE_TEXT_MAX = 200_000;
/** Threads tracked at once; the oldest are dropped first. */
const KEPT_LIVE_THREADS_MAX = 500;

export class KeptLiveText {
  private readonly buffers = new Map<string, string>();

  observe(event: RuntimeEvent): void {
    const threadId = event.threadId;
    if (!threadId) return;
    if (event.type === "content.delta") {
      if (event.streamKind !== "assistant_text" || !event.delta) return;
      const before = this.buffers.get(threadId) ?? "";
      const next = before + event.delta;
      // Re-insert so the map's order is the most recently written last.
      this.buffers.delete(threadId);
      this.buffers.set(threadId, next.length > KEPT_LIVE_TEXT_MAX ? next.slice(-KEPT_LIVE_TEXT_MAX) : next);
      while (this.buffers.size > KEPT_LIVE_THREADS_MAX) {
        const oldest = this.buffers.keys().next().value;
        if (oldest === undefined) break;
        this.buffers.delete(oldest);
      }
      return;
    }
    // The turn's final words arrive as the item itself; a new turn or a
    // settled one starts clean.
    if (
      event.type === "turn.started" ||
      event.type === "turn.completed" ||
      (event.type === "item.completed" && event.itemType === "assistant_text")
    ) {
      this.buffers.delete(threadId);
    }
  }

  /** The stopped reply's written words, or null; taken once. */
  take(threadId: string): string | null {
    const text = this.buffers.get(threadId);
    this.buffers.delete(threadId);
    return text && text.trim() ? text : null;
  }
}

/** The one buffer the bus feeds (MemberLiveText.observe) and a person's
 * Stop reads from (server/index-leaves/stopDirectThreadByPerson.ts). */
export const keptLiveText = new KeptLiveText();