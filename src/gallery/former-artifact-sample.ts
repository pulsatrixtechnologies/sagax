/** A former artifact for the galleries (D-20261209-036): a small board that
 * reads its data through window.sagax, as a saved widget does. Generic
 * sample data. Not shipped in the app. */
import type { Artifact } from "../../shared/artifacts.ts";

export function formerArtifactSample(french: boolean, now: number): Artifact {
  const words = french
    ? { title: "Vue de la file", open: "Ouverts", waiting: "En attente", done: "Fermés aujourd'hui", queue: "File", count: "Billets", rows: ["Soutien", "Projets", "Facturation"] }
    : { title: "Queue overview", open: "Open", waiting: "Waiting", done: "Closed today", queue: "Queue", count: "Tickets", rows: ["Support", "Projects", "Billing"] };
  const html = `<style>
  .board{display:grid;gap:12px;padding:16px;font-family:inherit}
  .tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
  .tile{border:1px solid var(--border);border-radius:12px;padding:14px;background:var(--card)}
  .tile b{display:block;font-size:28px;line-height:1.1}
  .tile span,th{color:var(--muted-foreground);font-size:12px;font-weight:500}
  table{width:100%;border-collapse:collapse;border:1px solid var(--border);border-radius:12px;overflow:hidden;background:var(--card)}
  td,th{text-align:left;padding:9px 12px;border-bottom:1px solid var(--border);font-size:13px}
  tr:last-child td{border-bottom:0}
  td:last-child,th:last-child{text-align:right}
</style>
<div class="board">
  <div class="tiles">
    <div class="tile"><b id="open">-</b><span>${words.open}</span></div>
    <div class="tile"><b id="waiting">-</b><span>${words.waiting}</span></div>
    <div class="tile"><b id="done">-</b><span>${words.done}</span></div>
  </div>
  <table><thead><tr><th>${words.queue}</th><th>${words.count}</th></tr></thead><tbody id="rows"></tbody></table>
</div>
<script>
  sagax.onData(function (data) {
    for (var key of ["open", "waiting", "done"]) document.getElementById(key).textContent = data[key];
    document.getElementById("rows").innerHTML = data.queues.map(function (row) { return "<tr><td>" + row[0] + "</td><td>" + row[1] + "</td></tr>"; }).join("");
  });
</script>`;
  return {
    id: "art_gallery00001", botId: "bot-gallery", threadId: "thread-gallery", title: words.title, html,
    source: { kind: "command", command: "cat queue.json" }, intervalSeconds: 300,
    favorite: true, popped: false, createdAt: now - 12 * 86_400_000, updatedAt: now - 3 * 3_600_000, rev: 4,
    refresh: { state: "ok", failures: 0, lastRunAt: now - 120_000, lastOkAt: now - 120_000 },
    data: { at: now - 120_000, value: { open: 18, waiting: 6, done: 11, queues: [[words.rows[0], 9], [words.rows[1], 5], [words.rows[2], 4]] } },
  };
}
