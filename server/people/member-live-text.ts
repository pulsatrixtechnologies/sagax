// The words a bot is writing right now, per thread. Two readers share this
// one buffer: the member API's streamed turn (Perspicax master plan
// 2026-10-09, lot C.3) sees at most MEMBER_LIVE_TEXT_MAX characters, and a
// person's Stop takes the whole reply written so far (up to REPLY_TEXT_MAX)
// because an interrupted turn never delivers its final assistant item
// (#10178). One store, so a change to what is kept is made once.
//
// Fed by the runtime bus: an assistant text delta adds to the thread's
// buffer, a finished assistant item, a new turn or the end of the turn
// clears it (the finished words are in the thread by then). Reasoning text
// is never kept. Memory only; the newest characters are the ones kept.
import type { RuntimeEvent } from "../../shared/runtime-events.ts";

/** The most of a thread's partial text the member API reads. */
export const MEMBER_LIVE_TEXT_MAX = 4_000;
/** The most kept for the reply a person's Stop lands in the conversation. */
export const REPLY_TEXT_MAX = 200_000;
/** Threads tracked at once; the oldest are dropped first. */
export const MEMBER_LIVE_THREADS_MAX = 500;

export class MemberLiveText {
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
      this.buffers.set(threadId, next.length > REPLY_TEXT_MAX ? next.slice(-REPLY_TEXT_MAX) : next);
      while (this.buffers.size > MEMBER_LIVE_THREADS_MAX) {
        const oldest = this.buffers.keys().next().value;
        if (oldest === undefined) break;
        this.buffers.delete(oldest);
      }
      return;
    }
    if (
      event.type === "turn.started" ||
      event.type === "turn.completed" ||
      (event.type === "item.completed" && event.itemType === "assistant_text")
    ) {
      this.buffers.delete(threadId);
    }
  }

  /** The partial text of the thread's running reply, or null. Capped for
   * the member API; a Stop reads take() for the words it will store. */
  partial(threadId: string): string | null {
    const text = this.stored(threadId);
    if (!text) return null;
    return text.length > MEMBER_LIVE_TEXT_MAX ? text.slice(-MEMBER_LIVE_TEXT_MAX) : text;
  }

  /** The stopped reply's written words, or null; taken once. */
  take(threadId: string): string | null {
    const text = this.stored(threadId);
    this.buffers.delete(threadId);
    return text;
  }

  clear(threadId: string): void {
    this.buffers.delete(threadId);
  }

  private stored(threadId: string): string | null {
    const text = this.buffers.get(threadId);
    return text && text.trim() ? text : null;
  }
}
