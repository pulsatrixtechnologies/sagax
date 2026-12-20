// The measured side of the class of one request (Auto's classifyTask,
// server/models/model-auto.ts): the two facts the keywords cannot read --
// an attached image, and a very long text or large files -- the decision
// model's reading that stands in for the keyword scores, and the marks a
// pick carries for them. The keyword tables, the size limits and the
// attachment scanner stay in server/models/model-auto.ts and come in as
// deps, so this module reads without importing it back.
import type { AutoTaskClass } from "../../shared/auto-model.ts";

export type Classified = { taskClass: AutoTaskClass; signals: string[]; pictures?: true; decided?: true };

/** What a request may carry for the measurement: its words, its attached
 * files, the target bot's title and standing instructions, and what the
 * decision model read this request as (server/decider/task-class.ts),
 * asked by an asynchronous caller before the pick. It stands in for the
 * keyword scores only: an attached image and a very large request stay
 * rules. Absent: the keywords decide. */
export interface MeasureInput {
  text: string;
  attachments?: ReadonlyArray<{ kind: "image" | "file"; name?: string; bytes?: number }>;
  role?: string;
  decidedClass?: AutoTaskClass;
}

/** The pieces of the measurement that live with the keyword tables
 * (server/models/model-auto.ts): the attachment-tag scanner, the image
 * file pattern, and the three limits of a large request. */
export interface MeasureDeps {
  attachmentsOf: (text: string) => { text: string; attachments: Array<{ kind: "image" | "file"; name?: string; path?: string }> };
  imageFile: RegExp;
  largeTextChars: number;
  largeAttachmentBytes: number;
  manyFiles: number;
}

export interface MeasuredTask {
  text: string;
  images: number;
  files: Array<{ kind: "image" | "file"; name?: string; bytes?: number }>;
  bytes: number;
}

/** What a request carries, as Auto measures it: its words without the
 * attachment tags, and its attachments. */
export function measuredTask(input: MeasureInput, deps: MeasureDeps): MeasuredTask {
  const parsed = deps.attachmentsOf(input.text ?? "");
  const attachments: Array<{ kind: "image" | "file"; name?: string; bytes?: number }> = [...(input.attachments ?? []), ...parsed.attachments.filter((tag) =>
    !(input.attachments ?? []).some((given) => given.name !== undefined && given.name === tag.name))];
  const text = parsed.text.trim();
  const images = attachments.filter((item) => item.kind === "image" || deps.imageFile.test(item.name ?? "")).length;
  const files = attachments.filter((item) => item.kind === "file" && !deps.imageFile.test(item.name ?? ""));
  const bytes = attachments.reduce((total, item) => total + (item.bytes ?? 0), 0);
  return { text, images, files, bytes };
}

/** The two classes that are facts, not a reading of the words: an attached
 * image, and a very long text or large files. Null when neither holds. */
export function measuredClass(task: MeasuredTask, deps: MeasureDeps): Classified | null {
  const { text, images, files, bytes } = task;
  if (images > 0) {
    // `pictures`: the message carries some, so its model must read them (pickTier)
    return { taskClass: "vision", signals: [`image attachment (${images})`], pictures: true };
  }
  if (text.length > deps.largeTextChars || bytes > deps.largeAttachmentBytes || files.length >= deps.manyFiles) {
    const signal = text.length > deps.largeTextChars ? `long text (${text.length} chars)` : bytes > deps.largeAttachmentBytes ? `large attachments (${bytes} bytes)` : `${files.length} files`;
    return { taskClass: "large-context", signals: [signal] };
  }
  return null;
}

/** The words of a request the decision model may be asked about, or null
 * when a fact already decides its class (or it has no words): the question
 * replaces the keyword scores only. */
export function wordsToMeasure(input: MeasureInput, deps: MeasureDeps): string | null {
  const task = measuredTask(input, deps);
  return measuredClass(task, deps) || !task.text ? null : task.text;
}

/** The signal a class the decision model read carries. */
export const DECISION_MODEL_SIGNAL = "decision model";

/** The decision model's reading when it is one the keywords could have
 * made: it stands in for the keyword scores. Null without one. */
export function applyDecidedClass(input: MeasureInput, classPriority: readonly AutoTaskClass[]): Classified | null {
  if (input.decidedClass && input.decidedClass !== "large-context" && classPriority.includes(input.decidedClass)) {
    return { taskClass: input.decidedClass, signals: [DECISION_MODEL_SIGNAL], decided: true };
  }
  return null;
}

/** What the pick's sentence adds when the decision model read the class. */
export const DECISION_MODEL_NOTE = "The decision model read what kind of request this is.";

/** Marks a pick whose class came from the decision model
 * (server/decider/task-class.ts), not from the keywords: the pick's
 * sentence says so. */
export function classifiedBy<T extends { classifiedBy?: "decider" }>(pick: T, decided: true | undefined): T {
  return decided ? { ...pick, classifiedBy: "decider" } : pick;
}

/** One more sentence when the class came from the decision model instead
 * of the keywords. */
export function explainPickNote(sentence: string, markedBy: "decider" | undefined): string {
  return markedBy === "decider" ? `${sentence} ${DECISION_MODEL_NOTE}` : sentence;
}