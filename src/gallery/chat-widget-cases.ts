/** The conversations of #10171 and #10172 (?widgets=<case> of
 * interface-layouts.html): each defect the two issues name, drawn by the real
 * chat. Every name is synthetic. */
import type { Message } from "../state/store";
import { comparisonRoot } from "../../shared/widget-comparison";
import { parseWidgetInput, widgetActions, type WidgetPayload } from "../../shared/widget";
import { WIDGET_SAMPLES } from "../../shared/widget-samples";
import { postQuiz, decideQuiz, stripQuizKey } from "../../server/widgets/quiz";

type Draft = Pick<Message, "kind"> & Partial<Message>;

function widget(raw: unknown, extra: Partial<WidgetPayload> = {}): Draft {
  const parsed = parseWidgetInput(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return { kind: "widget", text: "", widget: { v: 1, root: parsed.value, ...extra } };
}

const choice = (value: string, title: string, caption: string) => ({
  type: "ListViewItem", value,
  children: [{ type: "Col", flex: 1, children: [{ type: "Text", value: title, weight: "medium" }, { type: "Caption", value: caption }] }],
});

function lists(fr: boolean): Draft[] {
  const list = {
    type: "ListView", name: "plan",
    title: fr ? "Comment veux-tu remplacer les postes de travail de la réception et de l'entrepôt ?" : "How do you want to replace the workstations of the front desk and the warehouse?",
    caption: fr ? "Choisis une option et je prépare la commande." : "Pick one and I'll prepare the order.",
    children: fr ? [
      choice("one", "Tout remplacer en une seule fin de semaine avec une équipe de quatre personnes sur place", "Le plus rapide, mais personne ne peut travailler le samedi ni le dimanche"),
      choice("two", "Remplacer un étage par semaine en gardant toujours deux postes de rechange prêts", "Trois semaines au total, sans arrêt de service pour la réception"),
      choice("three", "Attendre le prochain trimestre", "Rien ne change d'ici là"),
    ] : [
      choice("one", "Replace everything in a single weekend with a team of four people on site", "The fastest, but nobody can work on Saturday or Sunday"),
      choice("two", "Replace one floor per week and always keep two spare workstations ready", "Three weeks in all, with no interruption for the front desk"),
      choice("three", "Wait for the next quarter", "Nothing changes until then"),
    ],
    confirm: { label: fr ? "Prendre cette option" : "Pick this", action: { type: "plan.pick" } },
    cancel: { label: fr ? "Aucune" : "None of these", action: { type: "plan.none" } },
  };
  return [
    widget(list),
    widget(list, { settled: { ref: "confirm", label: list.confirm.label, tone: "confirm", at: 0, values: { plan: "two" } } }),
  ];
}

/** A quiz answered wrong, by the server's own code. */
function wrongQuiz(fr: boolean): Draft {
  const rows: Message[] = [];
  const store = {
    messagesFor: () => rows,
    groupByThread: () => undefined,
    appendMessage: (_thread: string, row: Omit<Message, "id" | "at">) => { const made = { ...row, id: "quiz", at: 0 } as Message; rows.push(made); return made; },
    patchMessage: (_thread: string, _id: string, patch: Partial<Message>) => (rows[0] = { ...rows[0]!, ...patch }),
  };
  const posted = postQuiz({
    store, threadId: "t-atlas", french: fr,
    root: {
      type: "Card", presentation: "quiz", title: fr ? "Quiz de culture générale" : "General knowledge quiz",
      questions: [{
        question: fr ? "Quel océan est le plus grand ?" : "Which ocean is the largest?",
        options: fr ? ["L'Atlantique", "L'Arctique", "Le Pacifique", "L'océan Indien"] : ["Atlantic", "Arctic", "Pacific", "Indian"],
        answer: 2, explanation: fr ? "Le Pacifique couvre à lui seul près d'un tiers du globe." : "The Pacific alone covers nearly a third of the globe.",
      }, { question: fr ? "Combien de minutes compte une heure ?" : "How many minutes are in an hour?", options: ["30", "60"], answer: 1 }],
    } as unknown as WidgetPayload["root"],
  });
  if (!posted.ok) throw new Error(posted.error);
  const decision = decideQuiz({ store, threadId: "t-atlas", message: rows[0]!, ref: "answer", values: { question: 0, choice: 0 } });
  if (!decision.ok) throw new Error(decision.error);
  return stripQuizKey(decision.message) as Message;
}

/** Days on both sides of a month's end. */
function booking(fr: boolean): Draft {
  return widget({
    type: "Card",
    children: [{
      type: "Booking", title: fr ? "Réserver un appel" : "Book a call", meetingType: fr ? "Suivi rapide" : "Quick sync", durationMinutes: 30, timeZone: "America/Toronto",
      slots: ["2026-11-27", "2026-11-28", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"].flatMap((day) => [`${day}T10:00:00-05:00`, `${day}T14:30:00-05:00`]),
    }],
  });
}

function comparison(fr: boolean): Draft {
  const built = comparisonRoot({
    french: fr, prompt: fr ? "Résume la semaine en une phrase." : "Sum up the week in one sentence.",
    columns: [
      { id: "run1", engine: "Alpha", model: "alpha-large", state: "done", text: fr ? "La file est revenue sous le seuil." : "The queue is back under the threshold.", durationMs: 6900, threadId: "t1" },
      { id: "run2", engine: "Beta", model: "beta-fast", state: "done", text: fr ? "Cinq billets fermés, trois en attente." : "Five tickets closed, three waiting.", durationMs: 2300, threadId: "t2" },
    ],
  });
  if (!built.ok) throw new Error(built.error);
  return { kind: "text", text: "", widget: { v: 1, root: built.value } };
}

const table = (fr: boolean) => ({
  type: "Card", title: fr ? "Postes à remplacer" : "Workstations to replace",
  children: [{
    type: "Table",
    children: [[fr ? "Poste" : "Station", fr ? "Âge" : "Age"], ["A-101", "6"], ["A-102", "5"], ["B-201", "7"]].map((cells, row) => ({
      type: "Table.Row", ...(row === 0 ? { header: true } : {}), children: cells.map((value) => ({ type: "Table.Cell", children: [{ type: "Text", value }] })),
    })),
  }],
});

const fence = (html: string): Draft => ({ kind: "text", text: `\`\`\`widget\n${html}\n\`\`\`` });

const formHtml = (fr: boolean) => `<div class="stack">
  <div class="grid-2">
    <div class="field"><label class="label" for="t">${fr ? "Titre" : "Title"}</label><input id="t" class="input" value="${fr ? "Rappeler la réception" : "Call the front desk back"}"></div>
    <div class="field"><label class="label" for="w">${fr ? "Priorité du rappel" : "Callback priority"}</label><input id="w" class="input" value="${fr ? "Haute" : "High"}"></div>
  </div>
  <button class="btn">${fr ? "Enregistrer" : "Save"}</button>
</div>`;

const crashHtml = `<div id="out"></div><script>const rows = undefined; document.getElementById("out").textContent = rows.length + " rows";</script>`;

const wideHtml = (fr: boolean) => `<div style="display:flex;gap:8px;width:1180px">${Array.from({ length: 8 }, (_, i) =>
  `<div class="card card-content" style="flex:1"><div class="eyebrow">${fr ? "Semaine" : "Week"} ${i + 1}</div><div class="stat">${12 + i * 3}</div></div>`).join("")}</div>`;

const line = (text: string): Draft => ({ kind: "text", text });

const CASES: Record<string, (fr: boolean) => Draft[]> = {
  lists,
  // four rows under it: a row far from the end paints nothing outside itself
  outline: (fr) => [widget(table(fr)), ...(fr ? ["Je prépare la commande.", "Le fournisseur confirme.", "La livraison est prévue lundi.", "Tout est prêt."] : ["Preparing the order.", "The supplier confirms.", "Delivery is planned for Monday.", "All set."]).map(line)],
  states: (fr) => [wrongQuiz(fr), booking(fr)],
  frames: (fr) => [comparison(fr), widget(table(fr))],
  product: () => [widget(WIDGET_SAMPLES.shopping)],
  "booking-pending": () => {
    const draft = widget(WIDGET_SAMPLES.bookingCard);
    const slot = widgetActions(draft.widget!.root)[2]!;
    return [{ ...draft, widget: { ...draft.widget!, settled: { ref: slot.ref, label: slot.label, tone: "submit", at: 0 }, booking: { state: "pending", at: 0 } } }];
  },
  form: (fr) => [fence(formHtml(fr))],
  crash: () => [fence(crashHtml)],
  wide: (fr) => [fence(wideHtml(fr))],
};

/** The rows of a case, one after the other under `parent`. */
export function chatWidgetCase(name: string, fr: boolean, parent: string, at: number): Message[] {
  return (CASES[name]?.(fr) ?? []).map((draft, index) => ({
    ...draft, id: `w${index}`, role: "bot", at: at + index * 60_000, parentId: index ? `w${index - 1}` : parent,
  }) as Message);
}
