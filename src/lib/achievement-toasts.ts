// The unlock toasts' queue, kept pure so its rules are tested on their own
// (achievement-toasts.test.ts): one banner at a time, each unlock once (an
// unlock reported by the POST and by the live frame shows once), and never
// while the person is typing: a banner waits until the keyboard has been
// quiet for a moment. Unlocks that arrive together show as ONE banner with
// one animation and one sound, never one after the other (M-20261208-039):
// everything waiting when the banner may show leaves in the same group, once
// the burst has settled.
/** How long the earned banner stays before it fades. About four seconds, the mock-up's length. */
export const TOAST_SHOW_MS = 4_200;
export const TYPING_QUIET_MS = 1_800;
export const MAX_QUEUED = 50;
/** A burst of unlocks is over when none has arrived for this long: then they show together. */
export const GROUP_SETTLE_MS = 700;
/** Each unlock past the first keeps the grouped banner a little longer, up to this much more. */
export const GROUP_EXTRA_MS = 500;
export const GROUP_EXTRA_MAX_MS = 3_000;

export interface ToastQueueState {
  /** The toast on screen, if any: the first unlock of its group. */
  current: string | null;
  /** Every unlock the banner on screen stands for, `current` first. Empty when nothing shows. */
  group: string[];
  /** Waiting, oldest first. */
  queue: string[];
}

export class AchievementToastQueue {
  private state: ToastQueueState = { current: null, group: [], queue: [] };
  private lastQueuedAt = Number.NEGATIVE_INFINITY;
  private seen = new Set<string>();
  private listeners = new Set<() => void>();

  snapshot(): ToastQueueState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(next: ToastQueueState): void {
    this.state = next;
    for (const listener of this.listeners) listener();
  }

  /** Queue unlocks not shown yet. Returns how many were new. */
  enqueue(ids: readonly string[], now: number = Date.now()): number {
    const fresh = [...new Set(ids)].filter((id) => !this.seen.has(id));
    for (const id of fresh) this.seen.add(id);
    if (!fresh.length) return 0;
    this.lastQueuedAt = now;
    this.set({ ...this.state, queue: [...this.state.queue, ...fresh].slice(-MAX_QUEUED) });
    return fresh.length;
  }

  /** Remember unlocks without showing them (toasts turned off). */
  markSeen(ids: readonly string[]): void {
    for (const id of ids) this.seen.add(id);
  }

  /** Whether the banner may show now: nothing on screen, something waiting, the burst settled, the keyboard quiet. */
  ready(now: number, lastTypedAt: number): boolean {
    return this.state.current === null && this.state.queue.length > 0
      && now - this.lastQueuedAt >= GROUP_SETTLE_MS && now - lastTypedAt >= TYPING_QUIET_MS;
  }

  /** Put everything waiting on screen as one banner. Returns its first unlock. */
  advance(): string | null {
    const [next] = this.state.queue;
    if (next === undefined) return null;
    this.set({ current: next, group: this.state.queue, queue: [] });
    return next;
  }

  dismiss(): void {
    if (this.state.current === null) return;
    this.set({ ...this.state, current: null, group: [] });
  }

  reset(): void {
    this.seen.clear();
    this.lastQueuedAt = Number.NEGATIVE_INFINITY;
    this.set({ current: null, group: [], queue: [] });
  }
}

/** How long a banner of `count` unlocks stays before it fades. */
export function toastShowMs(count: number): number {
  return TOAST_SHOW_MS + Math.min(GROUP_EXTRA_MAX_MS, Math.max(0, count - 1) * GROUP_EXTRA_MS);
}

export const achievementToasts = new AchievementToastQueue();
