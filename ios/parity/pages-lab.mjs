// The pages lab (PARITY_PAGES=1 in fixture-server.mjs), for the captures of
// a page that refreshes itself on the iPhone and the iPad (M-20261210-003):
// its page card at the end of Ara's conversation and its row in her Library.
// Off by default: nothing of the reference dataset changes without it.
//
// Between the passes it leaves an artifacts.json the way a server from
// before kept one (invented content, two documents, its last data): the
// server's own migration (server/pages/page-source-migration.ts) moves it
// into the page registry at the second start. Ara's conversation gets the
// row the bot's save left (`artifactCard`), patched as the server patches it.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const PAGES_LAB = process.env.PARITY_PAGES === "1";
export const PAGES_LAB_ID = "art_parityBoard01";
export const PAGES_LAB_TITLE = "Tableau des ventes";

const board = (heading) => `<!doctype html><html><body style="font:15px system-ui;margin:0;padding:20px">
<h1 style="font-size:22px;margin:0 0 12px">${heading}</h1>
<div style="display:flex;gap:12px">
<div style="flex:1;padding:14px;border-radius:12px;background:rgba(127,127,127,.12)"><div>Commandes</div><b id=orders style="font-size:28px">-</b></div>
<div style="flex:1;padding:14px;border-radius:12px;background:rgba(127,127,127,.12)"><div>Total</div><b id=total style="font-size:28px">-</b></div>
</div>
<ul id=rows style="padding-left:18px"></ul>
<script>sagax.onData(function(d){orders.textContent=d.orders;total.textContent=d.total;rows.innerHTML=d.days.map(function(x){return "<li>"+x.day+" : "+x.total+"</li>"}).join("")})</script>
</body></html>`;

export function seedPagesLab(dataDir, ids) {
  const at = Date.now() - 5 * 60_000;
  const source = { kind: "command", command: "cat sales.json" };
  const value = { orders: 42, total: "3 180 $", days: [{ day: "Lundi", total: "640 $" }, { day: "Mardi", total: "910 $" }, { day: "Mercredi", total: "1 630 $" }] };
  writeFileSync(join(dataDir, "artifacts.json"), JSON.stringify({
    version: 1,
    artifacts: [{
      id: PAGES_LAB_ID, botId: ids.ara.id, threadId: ids.ara.threadId,
      title: PAGES_LAB_TITLE, html: board(PAGES_LAB_TITLE), source, intervalSeconds: 3600,
      favorite: true, popped: false, createdAt: at - 86_400_000, updatedAt: at, rev: 14,
      refresh: { state: "ok", failures: 0, lastRunAt: at, lastOkAt: at },
      data: { at, value },
    }],
    history: {
      [PAGES_LAB_ID]: [{ rev: 3, at: at - 86_400_000, title: PAGES_LAB_TITLE, html: board("Ventes"), source, intervalSeconds: 3600 }],
    },
  }), { mode: 0o600 });

  const db = new DatabaseSync(join(dataDir, "messages.db"));
  const leaf = db.prepare("SELECT active_leaf_id AS id FROM thread_state WHERE thread_id = ?").get(ids.ara.threadId)?.id;
  const record = {
    id: "pages-lab-card", at: Date.now() - 30_000, ...(leaf ? { parentId: leaf } : {}), role: "bot", kind: "text",
    text: `Page saved: ${PAGES_LAB_TITLE}`, artifactCard: { artifactId: PAGES_LAB_ID, title: PAGES_LAB_TITLE, rev: 14 },
    turnId: "turn-pages-lab-card", turnTerminal: true, turnSucceeded: true,
  };
  db.prepare("INSERT OR REPLACE INTO messages (thread_id, id, at, role, kind, text, json) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(ids.ara.threadId, record.id, record.at, record.role, record.kind, record.text, JSON.stringify(record));
  db.prepare("INSERT OR REPLACE INTO thread_state (thread_id, active_leaf_id) VALUES (?, ?)").run(ids.ara.threadId, record.id);
  db.close();
}
