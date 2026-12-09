// The unlock toasts' queue (achievement-toasts.ts): one banner at a time, each
// unlock once, a burst as one banner, never while the person types.
import { describe, expect, it } from "vitest";
import { AchievementToastQueue, GROUP_EXTRA_MAX_MS, GROUP_EXTRA_MS, GROUP_SETTLE_MS, MAX_QUEUED, TOAST_SHOW_MS, TYPING_QUIET_MS, toastShowMs } from "./achievement-toasts";

describe("achievement toast queue", () => {
  it("shows unlocks that arrive together as one banner, each unlock once (M-20261208-039)", () => {
    const queue = new AchievementToastQueue();
    expect(queue.enqueue(["first-words", "hello-bot", "first-words"], 1_000)).toBe(2);
    // the POST answer and the live frame both report it: still once
    expect(queue.enqueue(["first-words"], 1_100)).toBe(0);
    expect(queue.ready(10_000, 0)).toBe(true);
    // one banner for the two, never one after the other
    expect(queue.advance()).toBe("first-words");
    expect(queue.snapshot()).toEqual({ current: "first-words", group: ["first-words", "hello-bot"], queue: [] });
    expect(queue.ready(10_000, 0)).toBe(false);
    queue.dismiss();
    expect(queue.snapshot()).toEqual({ current: null, group: [], queue: [] });
    expect(queue.advance()).toBeNull();
    // an unlock earned later is a banner of its own
    queue.enqueue(["makeover"], 20_000);
    expect(queue.advance()).toBe("makeover");
    expect(queue.snapshot().group).toEqual(["makeover"]);
  });

  it("waits for a burst of unlocks to settle before it shows them", () => {
    const queue = new AchievementToastQueue();
    queue.enqueue(["first-words"], 5_000);
    expect(queue.ready(5_000 + GROUP_SETTLE_MS - 1, 0)).toBe(false);
    // a second one lands inside the wait: the wait starts again, and both leave together
    queue.enqueue(["hello-bot"], 5_300);
    expect(queue.ready(5_000 + GROUP_SETTLE_MS, 0)).toBe(false);
    expect(queue.ready(5_300 + GROUP_SETTLE_MS, 0)).toBe(true);
    queue.advance();
    expect(queue.snapshot().group).toEqual(["first-words", "hello-bot"]);
  });

  it("keeps a grouped banner a little longer, up to a limit", () => {
    expect(toastShowMs(1)).toBe(TOAST_SHOW_MS);
    expect(toastShowMs(3)).toBe(TOAST_SHOW_MS + 2 * GROUP_EXTRA_MS);
    expect(toastShowMs(40)).toBe(TOAST_SHOW_MS + GROUP_EXTRA_MAX_MS);
  });

  it("waits while the person types", () => {
    const queue = new AchievementToastQueue();
    queue.enqueue(["makeover"], 0);
    const typedAt = 50_000;
    expect(queue.ready(typedAt + 200, typedAt)).toBe(false);
    expect(queue.ready(typedAt + TYPING_QUIET_MS, typedAt)).toBe(true);
  });

  it("keeps a short stack and remembers unlocks shown nowhere", () => {
    const queue = new AchievementToastQueue();
    queue.enqueue(Array.from({ length: MAX_QUEUED + 4 }, (_, index) => `a${index}`));
    expect(queue.snapshot().queue).toHaveLength(MAX_QUEUED);
    expect(queue.snapshot().queue[0]).toBe("a4");
    queue.markSeen(["quiet"]);
    expect(queue.enqueue(["quiet"])).toBe(0);
    const told: number[] = [];
    const stop = queue.subscribe(() => told.push(1));
    queue.enqueue(["new"]);
    stop();
    queue.enqueue(["later"]);
    expect(told).toHaveLength(1);
  });
});
