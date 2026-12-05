// Starter apps (#6381): a few made-up apps a person copies into their own
// pages, then edits. A sample is a page like any other: the same one document
// a bot proposes with propose_page, the same sandbox and the same capabilities
// declaration it carries in its own HTML. Nothing here is published by the
// copy: the person publishes it from its own card, as every page.
//
// Shared state is what makes a copy worth keeping: a sample that keeps its
// rows in `window.sagax.page` keeps them for its person's copy too, once that
// copy is published (the state belongs to the page, not to the sample).
//
// Pure. The gallery in Settings > Published pages reads it, and the server
// reads it to answer GET /api/pages/samples (server/routes/published-pages.ts),
// so a copy is the same page whatever drew the gallery.
import { pageCapabilitiesOf, type PageCapabilities } from "../../shared/page-capabilities.ts";
import type { PageKind } from "../../shared/published-pages.ts";
import { stateRulesOf, type StateRules } from "../../shared/page-state.ts";

/** What a copy of a sample stores on the person's page. */
export interface PageAppSample {
  /** Stable id, never a uuid on screen. */
  id: string;
  /** What the person reads in the gallery. */
  title: string;
  summary: string;
  kind: PageKind;
  /** The whole page, as propose_page takes it. */
  content: string;
}

/** What the gallery says about a sample beside its name: the declarations the
 * server reads in its own HTML, the same ones a copy carries. Pure. */
export interface PageAppSampleFacts extends PageAppSample {
  /** What the sample declares it uses (its sagax-capabilities block), or null. */
  capabilities: PageCapabilities | null;
  /** Who may write each of its shared state keys (its sagax-state block). */
  state: StateRules;
}

/** A sample as the gallery and the server read it: its declarations come from
 * its own HTML, never from a second copy of the words here. Pure. */
export function pageAppSampleFacts(sample: PageAppSample): PageAppSampleFacts {
  return { ...sample, capabilities: pageCapabilitiesOf(sample.content), state: stateRulesOf(sample.content) };
}

/** The title a copy gets: "<title> (copy)", then "(copy 2)", while a page of
 * this person already carries that name. Pure. */
export function sampleCopyTitle(title: string, taken: readonly string[]): string {
  const base = title.replace(/\s*\((?:copy(?: \d+)?)\)\s*$/i, "");
  const used = new Set(taken.map((entry) => entry.trim().toLowerCase()));
  const first = `${base} (copy)`;
  if (!used.has(first.toLowerCase())) return first;
  let n = 2;
  while (used.has(`${base} (copy ${n})`.toLowerCase())) n += 1;
  return `${base} (copy ${n})`;
}

const STYLE = `
  *{box-sizing:border-box}
  body{margin:0;padding:24px;font:15px/1.5 system-ui,sans-serif;background:var(--bg,#fff);color:var(--fg,#111)}
  h1{font-size:20px;margin:0 0 4px}
  .lead{color:var(--fg-2,#555);margin:0 0 20px}
  .card{border:1px solid var(--border,#ddd);border-radius:10px;padding:16px;max-width:520px}
  form{display:flex;gap:8px;margin-bottom:12px}
  input{flex:1;padding:8px 10px;border:1px solid var(--border,#ddd);border-radius:8px;font:inherit;background:var(--surface,#fafafa);color:var(--fg,#111)}
  button{padding:8px 12px;border:1px solid var(--border,#ddd);border-radius:8px;background:var(--accent,#111);color:var(--accent-on,#fff);font:inherit;cursor:pointer}
  button.plain{background:transparent;color:var(--fg-2,#555)}
  ul{list-style:none;margin:0;padding:0}
  li{display:flex;align-items:center;gap:8px;padding:8px 0;border-top:1px solid var(--border,#ddd)}
  li span{flex:1}
  .empty{color:var(--fg-2,#555);padding:8px 0}
`;

/** One sample: its id is a name, never a uuid on screen. Pure. */
function sample(id: string, title: string, summary: string, kind: PageKind, declaration: string, body: string): PageAppSample {
  return {
    id: `sample-${id}`,
    title,
    summary,
    kind,
    content: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
<style>${STYLE}</style>
${declaration}</head>
<body>
<h1>${title}</h1>
<p class="lead">${summary}</p>
${body}
</body>
</html>
`,
  };
}

const TODO = sample("todo", "To do", "The rows you keep stay on this page for you and for whoever reads it.", "html",
  `<script type="application/sagax-state+json">${JSON.stringify({ "rows": "signed_in" })}</script>`, `
<div class="card">
  <form id="add"><input id="what" placeholder="Something to do" aria-label="Something to do"><button type="submit">Add</button></form>
  <ul id="rows"></ul>
</div>
<script>
(function(){
  var page=window.sagax.page,list=document.getElementById("rows"),form=document.getElementById("add"),input=document.getElementById("what");
  function rows(){return page.get("rows")||[]}
  function draw(){
    list.innerHTML="";
    var items=rows();
    if(!items.length){var empty=document.createElement("li");empty.className="empty";empty.textContent="Nothing here yet. Add your first row.";list.appendChild(empty);return}
    items.forEach(function(text,index){
      var row=document.createElement("li"),label=document.createElement("span"),done=document.createElement("button");
      label.textContent=text;done.type="button";done.className="plain";done.textContent="Done";
      done.addEventListener("click",function(){var next=rows().slice();next.splice(index,1);page.set("rows",next)});
      row.appendChild(label);row.appendChild(done);list.appendChild(row);
    });
  }
  form.addEventListener("submit",function(event){
    event.preventDefault();
    var text=input.value.trim();
    if(!text)return;
    page.set("rows",rows().concat([text]));
    input.value="";
  });
  page.ready.then(draw);
  page.subscribe(draw);
})();
</script>
`);

const LEDGER = sample("ledger", "Ledger", "A record of what you spent, kept on the page.", "html",
  `<script type="application/sagax-state+json">${JSON.stringify({ "rows": "signed_in" })}</script>`, `
<div class="card">
  <form id="add"><input id="what" placeholder="What you bought" aria-label="What you bought"><input id="amount" type="number" step="0.01" placeholder="0.00" aria-label="Amount" style="max-width:110px"><button type="submit">Add</button></form>
  <p>Total: <strong id="total">0.00</strong></p>
  <ul id="rows"></ul>
</div>
<script>
(function(){
  var page=window.sagax.page,list=document.getElementById("rows"),form=document.getElementById("add"),what=document.getElementById("what"),amount=document.getElementById("amount"),total=document.getElementById("total");
  function rows(){return page.get("rows")||[]}
  function draw(){
    list.innerHTML="";
    var items=rows(),sum=0;
    total.textContent=items.reduce(function(sum,row){sum+=Number(row.amount)||0;return sum},0).toFixed(2);
    items.forEach(function(row,index){
      var line=document.createElement("li"),label=document.createElement("span"),drop=document.createElement("button");
      label.textContent=row.what+"  "+(Number(row.amount)||0).toFixed(2);
      drop.type="button";drop.className="plain";drop.textContent="Remove";
      drop.addEventListener("click",function(){var next=rows().slice();next.splice(index,1);page.set("rows",next)});
      line.appendChild(label);line.appendChild(drop);list.appendChild(line);
    });
  }
  form.addEventListener("submit",function(event){
    event.preventDefault();
    var label=what.value.trim(),value=Number(amount.value);
    if(!label||!isFinite(value))return;
    page.set("rows",rows().concat([{what:label,amount:value}]));
    what.value="";amount.value="";
  });
  page.ready.then(draw);
  page.subscribe(draw);
})();
</script>
`);

const COHORTS = sample("cohorts", "Cohorts", "Group the people you follow and keep the names of each group.", "html",
  `<script type="application/sagax-state+json">${JSON.stringify({ "rows": "signed_in" })}</script>`, `
<div class="card">
  <form id="add"><input id="group" placeholder="Group name" aria-label="Group name"><input id="people" placeholder="Names, separated by commas" aria-label="Names"><button type="submit">Add</button></form>
  <ul id="rows"></ul>
</div>
<script>
(function(){
  var page=window.sagax.page,list=document.getElementById("rows"),form=document.getElementById("add"),group=document.getElementById("group"),people=document.getElementById("people");
  function rows(){return page.get("rows")||{}}
  function draw(){
    list.innerHTML="";
    var entries=Object.entries(rows());
    if(!entries.length){var empty=document.createElement("li");empty.className="empty";empty.textContent="No group yet.";list.appendChild(empty);return}
    entries.forEach(function(entry){
      var line=document.createElement("li"),label=document.createElement("span"),drop=document.createElement("button");
      label.textContent=entry[0]+" ("+entry[1].length+")";
      drop.type="button";drop.className="plain";drop.textContent="Remove";
      drop.addEventListener("click",function(){var next=rows();delete next[entry[0]];page.set("rows",next)});
      line.appendChild(label);line.appendChild(drop);list.appendChild(line);
    });
  }
  form.addEventListener("submit",function(event){
    event.preventDefault();
    var name=group.value.trim(),names=people.value.split(",").map(function(name){return name.trim()}).filter(Boolean);
    if(!name||!names.length)return;
    var next=rows();
    next[name]=(next[name]||[]).concat(names.filter(function(name){return !next[name].includes(name)}));
    page.set("rows",next);
    group.value="";people.value="";
  });
  page.ready.then(draw);
  page.subscribe(draw);
})();
</script>
`);

/** A short document: a sample that needs no shared state. Pure. */
const BRIEF = sample("brief", "One page brief", "A page you fill in before you write.", "markdown", "", `
# One page brief

## What this is for

Write one sentence of why.

## Who it is for

One name, one need.

## What I will leave out

List it.

## Next step

One action, one date.
`);

/** The gallery, in the order it is drawn. Pure. */
export const PAGE_APP_SAMPLES: readonly PageAppSample[] = [TODO, LEDGER, COHORTS, BRIEF];

/** One sample by id, or undefined. Pure. */
export function pageAppSample(id: string): PageAppSample | undefined {
  return PAGE_APP_SAMPLES.find((sample) => sample.id === id);
}