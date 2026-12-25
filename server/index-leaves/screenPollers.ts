// @ts-nocheck
/** The live screen poller table (screenPollers, SCREEN_* limits,
 * stopScreenPoller, settledScreenHashes, shownScreenHash). Pure move from
 * server/index.ts (issue #5799, lot L2). */
import { screenFrameHash } from "../computer/screen-frame-gate.ts";
import type { ScreenPoller } from "./screenPoller.ts";
export type Host = Record<string, any>;

export function createScreenPollers(getHost: () => Host): any {
  const host = getHost;
  // ── live screen: poll the bot's computer while it works ───────────────
  // Frames stream to clients as SSE {kind:'screen'} (the "Bot's screen"
  // panel); the final frame is folded into the transcript on turn end.
  const screenPollers = new Map<string, ScreenPoller>();

  /** The preview shares the boat's single command endpoint with the agent's
   * own actions, so every frame we take is latency stolen from the work the
   * user is waiting on. Hence: a slow interval, a floor between captures,
   * and never two in flight. */
  const SCREEN_POLL_MS = 6000;
  const SCREEN_MIN_GAP_MS = 3000;
  const SCREEN_SETTLE_TIMEOUT_MS = 10_000;

  function stopScreenPoller(botId: string, threadId?: string) {
    for (const [id, entry] of screenPollers) {
      if (entry.botId !== botId || (threadId && id !== threadId)) continue;
      if (entry.timer) clearInterval(entry.timer);
      screenPollers.delete(id);
    }
  }

  /** sha256 of the frame each bot last settled into a transcript — the
   * comparison the hash gate needs is "this turn's end state against what
   * the reader can already see". Keyed per bot (one physical screen, however
   * many threads it reports into); a cold entry is seeded from the thread's
   * newest screen message so a restart does not re-picture the same idle
   * desktop either. */
  const settledScreenHashes = new Map<string, string>();

  function shownScreenHash(threadId: string): string | undefined {
    const known = settledScreenHashes.get(threadId);
    if (known) return known;
    const shown = host().store.messagesFor(threadId).findLast((m) => m.kind === "screen" && Boolean(m.png));
    return shown?.png ? screenFrameHash(shown.png) : undefined;
  }
  return { screenPollers, SCREEN_POLL_MS, SCREEN_MIN_GAP_MS, SCREEN_SETTLE_TIMEOUT_MS, stopScreenPoller, settledScreenHashes, shownScreenHash };
}