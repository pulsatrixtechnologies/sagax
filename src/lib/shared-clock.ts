import { useEffect, useState } from "react";

type ClockListener = (now: number) => void;

interface ClockBucket {
  doc: Document | undefined;
  timer: number;
  sync: () => void;
  listeners: Set<ClockListener>;
}

const buckets = new Map<number, ClockBucket>();

/**
 * Subscribes to a shared visibility-aware wall clock for the given `intervalMs`.
 * All mounted components requesting the same interval share a single `setInterval` and
 * `visibilitychange` listener, pausing ticks while the document is hidden and syncing
 * immediately when the tab becomes visible again.
 */
export function useSharedClock(intervalMs: number, refreshed?: unknown): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (refreshed) setNow(Date.now());
  }, [refreshed]);
  useEffect(() => {
    const doc = typeof document === "undefined" ? undefined : document;
    let bucket = buckets.get(intervalMs);
    if (bucket && bucket.doc !== doc) {
      window.clearInterval(bucket.timer);
      bucket.doc?.removeEventListener("visibilitychange", bucket.sync);
      buckets.delete(intervalMs);
      bucket = undefined;
    }
    if (!bucket) {
      const listeners = new Set<ClockListener>();
      const sync = () => {
        if (doc && doc.visibilityState !== "visible") return;
        const next = Date.now();
        for (const notify of listeners) notify(next);
      };
      bucket = { doc, timer: window.setInterval(sync, intervalMs), sync, listeners };
      doc?.addEventListener("visibilitychange", sync);
      buckets.set(intervalMs, bucket);
    }
    const active = bucket;
    active.listeners.add(setNow);
    return () => {
      active.listeners.delete(setNow);
      if (active.listeners.size === 0) {
        window.clearInterval(active.timer);
        active.doc?.removeEventListener("visibilitychange", active.sync);
        if (buckets.get(intervalMs) === active) buckets.delete(intervalMs);
      }
    };
  }, [intervalMs]);
  return now;
}
