// One row written at the end of a conversation of a test server's own
// database, while that server is stopped: a row only a bot's work leaves (a
// question in words, a tool call) that a test cannot ask the fake engine for.
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Returns the new row's id. `home` is the fixture's temp home. */
export function seedThreadMessage(home: string, threadId: string, row: (id: string) => Record<string, unknown>): string {
  const id = `seed-${randomUUID()}`;
  const db = new DatabaseSync(join(home, ".sagax", "messages.db"));
  try {
    const leaf = db.prepare("SELECT active_leaf_id AS leaf FROM thread_state WHERE thread_id = ?").get(threadId) as { leaf?: string | null } | undefined;
    const message: Record<string, unknown> = { id, at: Date.now(), role: "bot", kind: "text", ...(leaf?.leaf ? { parentId: leaf.leaf } : {}), ...row(id) };
    db.prepare("INSERT INTO messages(thread_id,id,at,role,kind,text,json) VALUES(?,?,?,?,?,?,?)")
      .run(threadId, id, message.at as number, String(message.role), String(message.kind), typeof message.text === "string" ? message.text : null, JSON.stringify(message));
    db.prepare("INSERT INTO thread_state (thread_id, active_leaf_id) VALUES (?, ?) ON CONFLICT(thread_id) DO UPDATE SET active_leaf_id = excluded.active_leaf_id").run(threadId, id);
  } finally {
    db.close();
  }
  return id;
}
