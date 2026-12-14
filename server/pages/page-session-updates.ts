// One Yjs update fixture for the live document's tests: an edit as the CRDT
// sees it, so a test never builds the same merge twice (review of #7910,
// finding 8). Pure: a Doc is opened on the current state, the text is
// inserted, and the update it produces is the only thing returned.
import { applyUpdate, Doc } from "yjs";

import { PAGE_SESSION_TEXT } from "./page-session.ts";

/** The update that inserts `text` at `index` of the document in `state`. */
export function insert(state: Uint8Array, index: number, text: string): Uint8Array {
  const doc = new Doc();
  const updates: Uint8Array[] = [];
  doc.on("update", (update: Uint8Array) => updates.push(update));
  applyUpdate(doc, state);
  updates.length = 0;
  doc.getText(PAGE_SESSION_TEXT).insert(index, text);
  doc.destroy();
  const update = updates[0];
  if (!update) throw new Error("no update");
  return update;
}
