import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { createAttachmentNameIndex } from "./message-db-attachment-names.ts";

it("shares a yielding upload scan and tracks edits and deletions between slices", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE messages(thread_id TEXT, id TEXT, json TEXT)");
    const name = "e3d82319-2472-49be-a211-3c77e9c234af.jpg";
    const insert = db.prepare("INSERT INTO messages VALUES (?, ?, ?)");
    insert.run("early", "a", name);
    insert.run("gone", "b", name);
    for (let i = 0; i < 700; i++) insert.run("later", String(i), name);
    const index = createAttachmentNameIndex({ database: () => db });
    const pending = index.ready(name);
    expect(index.ready(name)).toBe(pending);
    expect(index.builds).toBe(0);
    db.exec("UPDATE messages SET json = '' WHERE id = 'a'");
    index.written("early", "a", "");
    db.exec("DELETE FROM messages WHERE id = 'b'");
    index.messageDeleted("gone", "b");
    await pending;
    expect(index.threadsFor(name)).toEqual(["later"]);
    expect(index.builds).toBe(1);
    expect(index.ready(name)).toBeNull();
  } finally { db.close(); }
});
