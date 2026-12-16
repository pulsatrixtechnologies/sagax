// The room thread's close fields of the client store (split out of model.ts
// to keep model.ts at its size pin). GroupTaskUpdatePatch's `closed` closes a
// finished thread (the server records who) or reopens it.

import type { ThreadCloser } from "./model";

/** The close fields a person conversation's thread carries (merged into
 * GroupTask below; kept out of model.ts to keep that file at its size pin). */
export interface RoomTaskCloseFields {
  /** Who closed this finished thread (a person: empty botId); the row reads
   * it like a bot thread's, and the server clears it when the thread gets a
   * new message (#8082). */
  closedBy?: ThreadCloser;
}

declare module "./model" {
  interface GroupTask extends RoomTaskCloseFields {}
}