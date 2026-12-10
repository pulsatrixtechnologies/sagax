import { useState } from "react";
import { WidgetMessage } from "@/components/widget/WidgetMessage";
import { activeLocale } from "@/lib/i18n";
import { BotEditorStore, initialState, type Action, type Message, type useStore } from "@/state/store";
import {
  comparisonAction, comparisonColumns, comparisonLabels, comparisonRoot, comparisonText, type ComparisonColumn,
} from "../../shared/widget-comparison";

// The comparison card with invented answers. Every state comes from the same builder the server uses;
// a click only changes this sample, as in the other rich answer galleries.
const params = new URLSearchParams(location.search);
const french = activeLocale() === "fr";
const realFetch = window.fetch.bind(window);

const prompt = french ? "Résume en trois lignes les prêts de la semaine à la bibliothèque." : "Summarise this week's library loans in three lines.";
const answers = french
  ? [
    "**Prêts de la semaine**\n\n- 412 livres sortis, 38 de plus que la semaine dernière\n- Les romans jeunesse restent en tête\n- 9 retards à relancer lundi",
    "Cette semaine, 412 livres ont été empruntés. Les romans jeunesse dominent encore. Neuf retards sont à relancer lundi.",
    "412 prêts, en hausse de 38. Jeunesse en tête. 9 retards.",
  ]
  : [
    "**Loans this week**\n\n- 412 books checked out, 38 more than last week\n- Children's fiction still leads\n- 9 overdue items to chase on Monday",
    "This week 412 books were borrowed. Children's fiction is still on top. Nine overdue items need a reminder on Monday.",
    "412 loans, up 38. Children's fiction leads. 9 overdue.",
  ];
const base: ComparisonColumn[] = [
  { id: "run1", engine: "Alpha", model: "alpha-large", state: "done", text: answers[0], durationMs: 6_900, costUsd: 0.0142, threadId: "t1" },
  { id: "run2", engine: "Beta", model: "beta-fast", state: "done", text: answers[1], durationMs: 2_300, costUsd: 0.0021, threadId: "t2" },
  // an engine that declared no cost: nothing is shown for it
  { id: "run3", engine: "Gamma", model: "gamma-mini", state: "done", text: answers[2], durationMs: 1_100, threadId: "t3" },
];
const withState = (...next: Array<Partial<ComparisonColumn>>): ComparisonColumn[] => base.map((column, index) => ({ ...column, ...next[index] }));
const running = (): Partial<ComparisonColumn> => ({ state: "running", text: undefined, durationMs: undefined, costUsd: undefined });
const STATES: Record<string, ComparisonColumn[]> = {
  running: withState(running(), { ...base[1] }, running()),
  mixed: withState({}, { state: "failed", text: undefined, costUsd: undefined, reason: french ? "Le moteur n’est pas connecté" : "The engine is not signed in" }, running()),
  done: withState({}, {}, {}),
  stopped: withState({}, { state: "stopped", text: undefined, durationMs: undefined, costUsd: undefined }, { state: "stopped", text: undefined, durationMs: undefined }),
  preferred: withState({}, {}, {}),
};

function rowFor(columns: ComparisonColumn[], preferredId?: string): Message {
  const built = comparisonRoot({ prompt, columns, french });
  if (!built.ok) throw new Error(built.error);
  const root = { ...built.value, ...(preferredId ? { preferred: preferredId } : {}) };
  const settled = preferredId ? { ref: "prefer", label: comparisonLabels(french).preferred, tone: "confirm" as const, at: 1 } : undefined;
  return {
    id: "gallery-comparison", role: "bot", kind: "text", at: 1, text: comparisonText(root),
    widget: { v: 1, root, ...(settled ? { settled } : {}) },
  } as Message;
}

export function ComparisonGallery() {
  const initial = params.get("state") ?? "mixed";
  const [row, setRow] = useState<Message>(() => rowFor(STATES[initial] ?? STATES.mixed!, initial === "preferred" ? "run2" : undefined));
  const [outcome, setOutcome] = useState("");
  const dispatch = (action: Action) => {
    if (action.type === "messagePatched") setRow(action.message);
  };
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input.toString() : input.url, location.href);
    if (url.pathname !== "/api/bots/gallery/messages" || init?.method !== "POST") return realFetch(input, init);
    const press = JSON.parse(String(init.body)).widgetAction as { ref: string };
    const root = row.widget!.root;
    const action = comparisonAction(root, press.ref);
    const columns = comparisonColumns(root);
    if (action?.kind === "stop") {
      const next = rowFor(columns.map((column) => column.state === "running" ? { ...column, state: "stopped" as const } : column));
      setOutcome(french ? "Les exécutions en cours sont arrêtées." : "The runs still going are stopped.");
      return Response.json({ ok: true, threadId: "gallery", widgetMessage: next });
    }
    if (action?.kind === "prefer") {
      const next = rowFor(columns, action.column);
      const chosen = columns.find((column) => column.id === action.column);
      setOutcome(french ? `La réponse de ${chosen?.model} devient la réponse de la conversation.` : `The answer of ${chosen?.model} is now the conversation's answer.`);
      return Response.json({ ok: true, threadId: "gallery", widgetMessage: next });
    }
    return Response.json({ ok: false }, { status: 400 });
  }) as typeof window.fetch;
  const store = { state: { ...initialState }, dispatch, flushBotPatches: async () => null } as unknown as ReturnType<typeof useStore>;
  const finish = () => {
    const columns = comparisonColumns(row.widget!.root);
    const index = columns.findIndex((column) => column.state === "running");
    if (index < 0) return;
    columns[index] = { ...base[index]! };
    setRow(rowFor(columns));
  };
  return (
    <BotEditorStore value={store}>
      <section className="bg-app p-4 text-ink sm:p-8">
        <div className="mx-auto flex max-w-[1040px] flex-col gap-4">
          <div className="max-w-[85%] self-end rounded-2xl bg-card px-4 py-2.5 text-sm">
            {french ? "Compare trois modèles sur cette demande : " : "Compare three models on this request: "}{prompt}
          </div>
          <div data-gallery-comparison>
            {params.has("text")
              ? <WidgetMessage botId="gallery" threadId="gallery" message={{ ...row, widget: undefined }} />
              : <WidgetMessage botId="gallery" threadId="gallery" message={row} />}
          </div>
          <output className="text-sm text-ink-secondary">{outcome}</output>
          {!params.has("bare") && (
            <div className="flex flex-wrap gap-2 text-sm">
              {Object.keys(STATES).map((key) => (
                <button key={key} type="button" className="rounded-full bg-card px-3 py-1" onClick={() => {
                  setOutcome("");
                  setRow(rowFor(STATES[key]!, key === "preferred" ? "run2" : undefined));
                }}>{key}</button>
              ))}
              <button type="button" className="rounded-full bg-card px-3 py-1" onClick={finish}>{french ? "Terminer une exécution" : "Finish a run"}</button>
            </div>
          )}
        </div>
      </section>
    </BotEditorStore>
  );
}
