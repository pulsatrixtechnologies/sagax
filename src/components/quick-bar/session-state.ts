import type { PickContent, PickNote } from "./protocol";

// The quick bar's conversation state. Its own module so the picks and the
// target read it without importing session.ts, which imports them (src cycle
// ceiling 0).

/** A pick held for the next message: what the main process read, with the id its chip removes it by. */
/** pass: the point layer it was taken in, when it came from one. */
export type HeldPick = PickContent & { id: string; pass?: number };

export interface Session {
  viewer: string;
  dot?: boolean;
  reading?: boolean;
  botId: string;
  threadId: string;
  entryTitle?: string;
  creating?: boolean;
  first?: string;
  error?: string;
  /** What the person picked in other apps for the next message, and why the last pick gave nothing. */
  picks?: HeldPick[];
  note?: PickNote;
}
