// A sample page that keeps its own rows (#6437). The three rows are the
// page as published. A later put, from the conversation's bot, adds a row
// the page reads back through sagax.store when that bridge is present.
export interface RecordRow {
  id: string;
  place: string;
  note: string;
  count: number;
}

export const RECORDS_COLLECTION = "rows";

export const RECORDS_ROWS: readonly RecordRow[] = [
  { id: "northwind", place: "Northwind", note: "Shelf count", count: 12 },
  { id: "acme", place: "Acme", note: "Regular visit", count: 4 },
  { id: "harbor", place: "Harbor", note: "Holiday crate", count: 7 },
];

/** What a bot put adds. It is not in the published page. */
export const RECORDS_ADDED: RecordRow = { id: "lumen", place: "Lumen", note: "Desk note", count: 3 };

function rowsMarkup(rows: readonly RecordRow[]): string {
  return rows.map((row) => `<tr data-id="${row.id}"><td data-label="Place">${row.place}</td><td data-label="Note">${row.note}</td><td data-label="Count">${row.count}</td></tr>`).join("");
}

/** One complete document: inline CSS, a native button, light and dark, a phone layout. */
export function recordsPageHtml(): string {
  const caps = JSON.stringify({ store: { [RECORDS_COLLECTION]: { write: "owner", scope: "shared" } } });
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Records</title>
<script type="application/sagax-capabilities+json">${caps}</script>
<style>
  :root { color-scheme: light dark; }
  html { background: light-dark(#f3f0e8, #161410); }
  body {
    margin: 0; min-height: 100vh; box-sizing: border-box;
    padding: 28px 24px 40px;
    font: 16px/1.45 system-ui, sans-serif;
    color: light-dark(#1c1915, #f3f0e8);
    background: light-dark(#f3f0e8, #161410);
  }
  main { max-width: 720px; margin: 0 auto; }
  h1 { font-size: 28px; font-weight: 650; letter-spacing: -0.02em; margin: 0 0 4px; }
  p.lead { margin: 0 0 18px; opacity: 0.72; }
  .bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 12px; }
  #count { font-size: 13px; letter-spacing: 0.04em; text-transform: uppercase; opacity: 0.65; }
  button {
    font: inherit; font-size: 14px; color: inherit; cursor: pointer;
    background: light-dark(#fff, #241f1a);
    border: 1px solid light-dark(#c9c1b4, #3d352c);
    border-radius: 999px; padding: 8px 16px;
  }
  button:focus { outline: none; }
  button:focus-visible { outline: 2px solid light-dark(#1d4e89, #9ec1eb); outline-offset: 3px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 12px 10px; border-bottom: 1px solid light-dark(#ddd4c6, #3a332c); }
  th { font-size: 12px; letter-spacing: 0.04em; text-transform: uppercase; opacity: 0.6; font-weight: 600; }
  td:last-child, th:last-child { text-align: right; }
  @media (max-width: 640px) {
    body { padding: 20px 16px 32px; }
    h1 { font-size: 24px; }
    table, thead, tbody, tr, th, td { display: block; }
    thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    tr { margin: 0 0 12px; padding: 4px 14px; border: 1px solid light-dark(#ddd4c6, #3a332c); border-radius: 14px; background: light-dark(#fff, #241f1a); }
    td { display: flex; justify-content: space-between; gap: 16px; border: 0; padding: 10px 0; text-align: right; }
    td::before { content: attr(data-label); font-size: 12px; letter-spacing: 0.04em; text-transform: uppercase; opacity: 0.6; }
  }
</style>
</head>
<body>
<main>
  <h1>Records</h1>
  <p class="lead">Places this page keeps for itself.</p>
  <div class="bar">
    <span id="count">${RECORDS_ROWS.length} records</span>
    <button type="button" id="refresh">Refresh</button>
  </div>
  <table>
    <thead><tr><th>Place</th><th>Note</th><th>Count</th></tr></thead>
    <tbody id="rows">${rowsMarkup(RECORDS_ROWS)}</tbody>
  </table>
</main>
<script>
const seed = ${JSON.stringify(RECORDS_ROWS)};
const collection = ${JSON.stringify(RECORDS_COLLECTION)};
function draw(rows) {
  const body = document.getElementById("rows");
  body.replaceChildren();
  for (const row of rows) {
    const tr = document.createElement("tr");
    tr.dataset.id = String(row.id ?? "");
    for (const [label, key] of [["Place", "place"], ["Note", "note"], ["Count", "count"]]) {
      const td = document.createElement("td");
      td.dataset.label = label;
      td.textContent = row[key] == null ? "" : String(row[key]);
      tr.append(td);
    }
    body.append(tr);
  }
  const count = document.getElementById("count");
  count.textContent = rows.length === 1 ? "1 record" : String(rows.length) + " records";
}
async function load() {
  const bridge = window.sagax && window.sagax.store;
  if (!bridge) { draw(seed); return; }
  const answer = await bridge.collection(collection).list();
  const docs = Array.isArray(answer) ? answer : (answer && answer.docs) || [];
  draw(docs.map((doc) => (doc && doc.value) || doc));
}
document.getElementById("refresh").addEventListener("click", () => { load(); });
load();
</script>
</body>
</html>
`;
}
