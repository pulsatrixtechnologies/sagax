// A piece of writing the bot says it is producing in phases (D-20261209-004).
// The phases are the bot's own declaration, nothing here guesses one from a
// silence or a length: a reply that declares none keeps the plain live bubble.
// The server stamps when a phase was first seen active and when it was seen
// done, so a duration exists only for a phase that was observed from its
// start to its end; the card never shows a percentage or a bar.
import type { WidgetRoot } from "./widget-node.ts";

export const WRITING_PRESENTATION = "writing";
export const WRITING_MAX_PHASES = 6;
export const WRITING_MIN_PHASES = 2;
export const WRITING_LABEL_MAX = 48;

export type WritingPhaseState = "waiting" | "active" | "done";
const STATES: readonly WritingPhaseState[] = ["waiting", "active", "done"];

/** One phase as the bot declares it. */
export interface WritingPhaseInput {
  label: string;
  state: WritingPhaseState;
}

/** One phase as it rides the live wire: `durationMs` only for a phase the
 * server saw active and then done. */
export interface WritingPhase extends WritingPhaseInput {
  durationMs?: number;
}

export function isWritingWidget(root: unknown): root is WidgetRoot & { type: "Card"; presentation: typeof WRITING_PRESENTATION } {
  if (!root || typeof root !== "object") return false;
  const { type, presentation } = root as Record<string, unknown>;
  return type === "Card" && presentation === WRITING_PRESENTATION;
}

export function parseWritingInput(root: unknown):
  | { ok: true; phases: WritingPhaseInput[] }
  | { ok: false; error: string } {
  const bad = {
    ok: false as const,
    error: `writing needs phases: ${WRITING_MIN_PHASES} to ${WRITING_MAX_PHASES} items {label (${WRITING_LABEL_MAX} characters), state: "waiting"|"active"|"done"}, at most one active.`,
  };
  const raw = root && typeof root === "object" ? (root as Record<string, unknown>).phases : undefined;
  if (!Array.isArray(raw) || raw.length < WRITING_MIN_PHASES || raw.length > WRITING_MAX_PHASES) return bad;
  const phases: WritingPhaseInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") return bad;
    const { label, state } = item as Record<string, unknown>;
    // eslint-disable-next-line no-control-regex
    const clean = typeof label === "string" ? label.replace(/[\u0000-\u001f\u007f]/g, " ").trim() : "";
    if (!clean || clean.length > WRITING_LABEL_MAX || !STATES.includes(state as WritingPhaseState)) return bad;
    phases.push({ label: clean, state: state as WritingPhaseState });
  }
  if (phases.filter((phase) => phase.state === "active").length > 1) return bad;
  return { ok: true, phases };
}

/** What the server keeps per conversation to stamp the phases it sees change. */
export interface WritingTrack {
  labels: string;
  phases: Array<{ state: WritingPhaseState; startedAt?: number; endedAt?: number }>;
  at: number;
}

/** The next wire state from the bot's declaration and the previous track. A
 * phase set that differs from the last one starts fresh. Never invents a time:
 * a phase that jumps from waiting to done has no duration. */
export function advanceWriting(previous: WritingTrack | undefined, input: readonly WritingPhaseInput[], now: number): { track: WritingTrack; phases: WritingPhase[] } {
  const labels = JSON.stringify(input.map((phase) => phase.label));
  const before = previous?.labels === labels ? previous.phases : [];
  const stamps = input.map((phase, index) => {
    const prior = before[index];
    const next = { state: phase.state, startedAt: prior?.startedAt, endedAt: prior?.endedAt };
    if (phase.state === "active" && prior?.state !== "active" && prior?.state !== "done") next.startedAt = now;
    if (phase.state === "done" && prior?.state !== "done") next.endedAt = now;
    if (phase.state === "waiting") { next.startedAt = undefined; next.endedAt = undefined; }
    return next;
  });
  const phases = input.map((phase, index): WritingPhase => {
    const stamp = stamps[index]!;
    const measured = phase.state === "done" && stamp.startedAt !== undefined && stamp.endedAt !== undefined;
    return measured ? { ...phase, durationMs: Math.max(0, stamp.endedAt! - stamp.startedAt!) } : { ...phase };
  });
  return { track: { labels, phases: stamps, at: now }, phases };
}
