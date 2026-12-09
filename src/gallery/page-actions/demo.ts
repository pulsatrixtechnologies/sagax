import type { PageAction } from "../../../shared/page-actions.ts";

export const demoActions: PageAction[] = [
  { name: "renameTicket", label: "Rename ticket", connector: "perspicax", tool: "cw_psa_write", operation: "update", resource: "service/tickets", targets: [42], fields: { summary: "string" }, precondition: "expect" },
  { name: "updateTimeNote", label: "Update time note", connector: "perspicax", tool: "cw_psa_write", operation: "update", resource: "time/entries", targets: [17], fields: { notes: "string" }, precondition: "expect" },
];

const reasonWords = {
  person_rule: "Ta règle d’approbation refuse la modification.",
  org_rule: "La règle de ton organisation refuse la modification.",
  declined: "Tu as refusé la demande.",
  response_lost: "Vérifie la valeur avant d’enregistrer de nouveau.",
  value_matches_after_loss: "La valeur actuelle correspond à ta saisie.",
};

const statusWords = {
  pending: "En attente",
  accepted: "Accepté",
  refused: "Refusé",
  conflict: "Conflit",
  unknown: "Résultat à vérifier",
};

export function pageActionsDemo(readOnly = false): string {
  return `<!doctype html><html lang="fr-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<script type="application/sagax-capabilities+json">${JSON.stringify({ actions: demoActions })}</script>
<style>
  body { margin: 0; padding: clamp(1rem, 4vw, 3rem); font: 1rem/1.5 system-ui; color: var(--foreground, CanvasText); background: var(--background, Canvas); }
  main { max-width: 44rem; margin: 0 auto; } h1 { margin: 0 0 1rem; font-size: clamp(1.5rem, 6vw, 2rem); } h2 { margin: 0; font-size: 1.125rem; }
  article { border: 1px solid color-mix(in srgb, currentColor 25%, transparent); border-radius: .75rem; padding: 1rem; margin-block: .75rem; }
  label, output { display: block; } label { margin-block: .65rem .2rem; }
  textarea, input, button { font: inherit; color: inherit; }
  textarea, input { box-sizing: border-box; width: 100%; background: transparent; border: 1px solid color-mix(in srgb, currentColor 60%, transparent); border-radius: .4rem; padding: .5rem; }
  button { margin-block-start: .65rem; min-height: 2.75rem; padding-inline: .8rem; background: var(--background, Canvas); border: 1px solid currentColor; border-radius: .45rem; }
  button:disabled { opacity: .55; } output { margin-block-start: .6rem; overflow-wrap: anywhere; }
  :focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
</style></head><body><main><h1>Suivi du service</h1>
<article data-action="updateTimeNote" data-row="17" data-field="notes"><h2>Entrée de temps 17</h2><label for="notes">Note</label>
<textarea id="notes" rows="3"></textarea><button type="button" disabled>Enregistrer la note</button><output role="status" aria-live="polite"></output></article>
<article data-action="renameTicket" data-row="42" data-field="summary"><h2>Billet 42</h2><label for="summary">Titre</label>
<input type="text" id="summary"><button type="button" disabled>Enregistrer le titre</button><output role="status" aria-live="polite"></output></article>
</main><script>
const labels = ${JSON.stringify(statusWords)};
const reasons = ${JSON.stringify(reasonWords)};
const readOnly = ${readOnly};
for (const row of document.querySelectorAll("[data-action]")) {
  const { action, field } = row.dataset;
  const rowId = Number(row.dataset.row);
  const button = row.querySelector("button"), input = row.querySelector("input,textarea"), output = row.querySelector("output");
  const api = window.sagax.page.actions;
  let expected, pending = false, dirty = false;
  input.addEventListener("input", () => { dirty = true; });
  function read(value) {
    if (pending || dirty) return;
    expected = value.expected;
    input.value = value.current ?? "";
    button.disabled = readOnly;
  }
  api.read(action, rowId).then(read, error => { output.textContent = error.message; });
  api.subscribe(action, rowId, read);
  button.addEventListener("click", () => {
    if (pending || !expected) return;
    pending = true;
    button.disabled = true;
    const sent = input.value;
    const requestId = crypto.randomUUID();
    output.textContent = labels.pending;
    input.readOnly = true;
    api.run(action, { rowId, values: { [field]: sent }, expected, requestId }).then(result => {
      let message = labels[result.state];
      if (result.state === "accepted") {
        expected = { [field]: result.current };
        input.value = result.current ?? "";
        dirty = false;
      } else if (result.state === "conflict" && Object.hasOwn(result, "current")) {
        expected = { [field]: result.current };
        message += " · Valeur actuelle : " + (result.current ?? "(vide)");
      } else if (result.message || reasons[result.reason] || result.reason) {
        message += " · " + (result.message || result.reason);
      }
      output.textContent = message;
      output.dataset.state = result.state;
    }, error => { output.textContent = labels.refused + " · " + error.message; }).finally(() => {
      pending = false;
      input.readOnly = false;
      button.disabled = false;
    });
  });
}
</script></body></html>`;
}
