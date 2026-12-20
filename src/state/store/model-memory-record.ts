// The Memory record panel's open fields of the client store (split out of
// model.ts to keep model.ts at its size pin). The panel opens on one record
// and the fact it opens at (a chip under a reply).

export type {};

declare module "./model" {
  interface AppState {
    /** The fact that record opens at (a chip under a reply, #8324), or null.
     * Written by every open, read only with `memoryRecordId`. */
    memoryRecordMark: string | null;
  }
}