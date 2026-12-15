// The one fixture of the live document's tests: an edit as a client's
// editor sends it, a Yjs update made against the state the session handed
// that client. Every test that types in a Page builds its update here.
import { applyUpdate, Doc } from "yjs";

import { PAGE_SESSION_TEXT } from "../pages/page-session.ts";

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
