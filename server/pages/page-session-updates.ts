// One Yjs update helper for the live document's tests and the session's
// rollback: an edit as the CRDT sees it, so a test never builds the same
// merge twice (review of #7910, finding 8). Pure: a Doc is opened on the
// current state, the text is inserted, and the update it produces is the
// only thing returned.
import { applyUpdate, Doc, encodeStateAsUpdateV2 } from "yjs";

import { PAGE_SESSION_TEXT } from "./page-session.ts";

/** The inverse of one local update: applied to the document that already
 * holds it, it undoes it (the refused-update rollback in page-session.ts).
 * The undo is encoded against `since` (the state before the update), so the
 * concurrent changes `since` holds are left alone and the undo removes only
 * what the refused update added. It is a V2 update: an inverse references
 * deletions the V1 encoder cannot address (yjs 13). Pure. */
export function invertUpdate(update: Uint8Array, since: Uint8Array): Uint8Array {
  const doc = new Doc();
  try {
    applyUpdate(doc, since);
    applyUpdate(doc, update);
    return encodeStateAsUpdateV2(doc, update);
  } finally {
    doc.destroy();
  }
}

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
