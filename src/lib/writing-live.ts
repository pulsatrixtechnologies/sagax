// The phases a bot declared for the piece of writing it is producing, per
// conversation (D-20261209-004). Kept apart from the text stream: the live
// bubble (src/components/LiveReply.tsx) reads it, and it is cleared when the
// turn starts or ends, so the settled reply carries no leftover chrome. The
// time a phase has been active is counted here from the moment this window
// first saw it active: a figure measured on this page, never guessed.
import { useSyncExternalStore } from "react";
import type { WritingPhase } from "../../shared/writing-phases";

export interface WritingLive {
  phases: WritingPhase[];
  /** per phase: when this window first saw it active (ms), if it did */
  activeSince: Array<number | undefined>;
}

let live: Record<string, WritingLive> = {};
const listeners = new Set<() => void>();
const emit = () => { for (const listener of listeners) listener(); };

export function setWritingLive(threadId: string, phases: readonly WritingPhase[], now = Date.now()): void {
  const before = live[threadId];
  const same = before && before.phases.length === phases.length && before.phases.every((phase, index) => phase.label === phases[index]!.label);
  const activeSince = phases.map((phase, index) =>
    phase.state === "active" ? (same && before.phases[index]!.state === "active" ? before.activeSince[index] : now) : undefined);
  live = { ...live, [threadId]: { phases: phases.map((phase) => ({ ...phase })), activeSince } };
  emit();
}

export function clearWritingLive(threadId: string): void {
  if (!(threadId in live)) return;
  const { [threadId]: _gone, ...rest } = live;
  live = rest;
  emit();
}

export function resetWritingLive(): void {
  live = {};
  emit();
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function useWritingLive(threadId: string | null | undefined): WritingLive | undefined {
  return useSyncExternalStore(subscribe, () => (threadId ? live[threadId] : undefined), () => undefined);
}
