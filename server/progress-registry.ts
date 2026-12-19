// A durable progress registry per thread (#5655): the objective, the steps
// with their status, the facts learned and the next step, kept on the thread
// record so long work survives compaction and session renewal instead of
// ending in premature victory. The bot keeps it with the progress_update
// tool (no approval: it writes only this thread's own registry, on the
// agents server); the current registry rides the volatile "progress" section
// of the system prompt on every engine, one line of it is copied into a
// compaction summary (remindProgressAfterCompaction), and a new session
// rebuilt from that summary reads it again.
//
// Stored on the thread record (store.ts TaskRecord.progress), server-private:
// bots.json persists it, a restart reads it back, and the person's clients
// never see it (it is the bot's working notes, shown to the model only).

export type ProgressStepStatus = "pending" | "done" | "blocked";

export interface ProgressStep {
  text: string;
  status: ProgressStepStatus;
}

export interface ProgressRecord {
  goal: string;
  steps: ProgressStep[];
  facts: string[];
  next: string;
  updatedAt: number;
}

/** Bounds: the registry rides the prompt every turn, so it stays small. */
export const PROGRESS_MAX_STEPS = 30;
export const PROGRESS_MAX_FACTS = 20;
export const PROGRESS_GOAL_MAX = 500;
export const PROGRESS_LINE_MAX = 240;

export interface ProgressUpdateInput {
  /** Replaces the objective. */
  goal?: string;
  /** Replaces the whole step list. */
  steps?: Array<{ text?: unknown; status?: unknown }>;
  /** Adds one fact (duplicates by exact text are ignored). */
  fact?: string;
  /** Removes one fact by its exact text. */
  unfact?: string;
  /** Replaces the next step. */
  next?: string;
}

const STATUSES: ReadonlySet<string> = new Set(["pending", "done", "blocked"]);

/** Applies one update to the thread's registry. Pure: returns the record to
 * store, or the refusal. `clear` removes the registry entirely. */
export function applyProgressUpdate(
  existing: ProgressRecord | undefined,
  input: ProgressUpdateInput & { clear?: boolean },
  clock: number = Date.now(),
): { ok: true; record: ProgressRecord | undefined } | { ok: false; error: string } {
  if (input.clear === true) return { ok: true, record: undefined };
  const record: ProgressRecord = existing
    ? { ...existing, steps: [...existing.steps], facts: [...existing.facts] }
    : { goal: "", steps: [], facts: [], next: "" , updatedAt: 0 };
  if (input.goal !== undefined) {
    if (typeof input.goal !== "string") return { ok: false, error: "goal: expected a string." };
    const text = input.goal.trim();
    if (!text) return { ok: false, error: "goal: expected a non-empty string." };
    if (text.length > PROGRESS_GOAL_MAX) return { ok: false, error: `goal: at most ${PROGRESS_GOAL_MAX} characters.` };
    record.goal = text;
  }
  if (input.steps !== undefined) {
    if (!Array.isArray(input.steps)) return { ok: false, error: "steps: expected a list of { text, status }." };
    if (input.steps.length > PROGRESS_MAX_STEPS) return { ok: false, error: `steps: at most ${PROGRESS_MAX_STEPS}.` };
    const steps: ProgressStep[] = [];
    for (const step of input.steps) {
      if (!step || typeof step !== "object" || typeof step.text !== "string" || !step.text.trim()) {
        return { ok: false, error: "steps: each step needs a non-empty text." };
      }
      if (step.text.trim().length > PROGRESS_LINE_MAX) return { ok: false, error: `steps: each text at most ${PROGRESS_LINE_MAX} characters.` };
      const status = typeof step.status === "string" ? step.status : "pending";
      if (!STATUSES.has(status)) return { ok: false, error: "steps: status is pending, done or blocked." };
      steps.push({ text: step.text.trim(), status: status as ProgressStepStatus });
    }
    record.steps = steps;
  }
  if (input.fact !== undefined) {
    const fact = typeof input.fact === "string" ? input.fact.trim() : "";
    if (!fact) return { ok: false, error: "fact: expected a non-empty string." };
    if (fact.length > PROGRESS_LINE_MAX) return { ok: false, error: `fact: at most ${PROGRESS_LINE_MAX} characters.` };
    if (!record.facts.some((kept) => kept === fact)) {
      if (record.facts.length >= PROGRESS_MAX_FACTS) return { ok: false, error: `facts: at most ${PROGRESS_MAX_FACTS}; remove one with unfact first.` };
      record.facts.push(fact);
    }
  }
  if (input.unfact !== undefined) {
    const fact = typeof input.unfact === "string" ? input.unfact.trim() : "";
    if (!fact) return { ok: false, error: "unfact: expected the exact text of a fact." };
    const kept = record.facts.filter((entry) => entry !== fact);
    if (kept.length === record.facts.length) return { ok: false, error: "unfact: no fact matches that exact text." };
    record.facts = kept;
  }
  if (input.next !== undefined) {
    const next = typeof input.next === "string" ? input.next.trim() : "";
    if (!next) return { ok: false, error: "next: expected a non-empty string." };
    if (next.length > PROGRESS_LINE_MAX) return { ok: false, error: `next: at most ${PROGRESS_LINE_MAX} characters.` };
    record.next = next;
  }
  if (!record.goal && !record.steps.length && !record.facts.length && !record.next) {
    return { ok: true, record: undefined };
  }
  record.updatedAt = clock;
  return { ok: true, record };
}

/** Reads back what is stored, for the prompt and the tool's read answer. */
export function progressPrompt(record: ProgressRecord | undefined): string {
  if (!record || (!record.goal && !record.steps.length && !record.facts.length && !record.next)) return "";
  const lines = ["\nProgress for this thread (durable; keep it current with progress_update):"];
  if (record.goal) lines.push(`Objective: ${record.goal}`);
  if (record.steps.length) {
    lines.push("Steps:");
    for (const step of record.steps) lines.push(`- [${step.status}] ${step.text}`);
  }
  if (record.facts.length) {
    lines.push("Facts:");
    for (const fact of record.facts) lines.push(`- ${fact}`);
  }
  if (record.next) lines.push(`Next: ${record.next}`);
  return `${lines.join("\n")}\n`;
}

/** One bounded line copied into a compaction summary, so a folded thread's
 * next session starts knowing where the work stands. */
export function progressSummaryLine(record: ProgressRecord | undefined): string {
  if (!record || (!record.goal && !record.steps.length && !record.facts.length && !record.next)) return "";
  const clip = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 3)}...` : value);
  const done = record.steps.filter((step) => step.status === "done").length;
  const parts = [
    record.goal ? `objective: ${clip(record.goal, 160)}` : "",
    record.steps.length ? `steps: ${done}/${record.steps.length} done` : "",
    record.next ? `next: ${clip(record.next, PROGRESS_LINE_MAX)}` : "",
  ].filter(Boolean);
  return `Progress registry (this thread): ${parts.join("; ")}`;
}

/** Appends the registry line to a compaction summary when it is not there
 * yet, the way remindAfterCompaction keeps the finish-until line. */
export function remindProgressAfterCompaction(summary: string, record: ProgressRecord | undefined): string {
  const line = progressSummaryLine(record);
  if (!line || summary.includes(line)) return summary;
  return `${summary}\n\n${line}`;
}