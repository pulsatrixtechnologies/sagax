import { useState } from "react";
import { ApprovalCard } from "@/components/ApprovalCard";
import { WidgetMessage } from "@/components/widget/WidgetMessage";
import { activeLocale } from "@/lib/i18n";
import type { Routine } from "@/lib/routines";
import { BotEditorStore, initialState, type Action, type Message, type useStore } from "@/state/store";

const params = new URLSearchParams(location.search);
const fr = activeLocale() === "fr";

const timeZone = "America/Toronto";
const summary = fr ? "Tous les lundis et jeudis à 9 h, heure de l’Est." : "Every Monday and Thursday at 9:00 AM Eastern time.";
const dates = [Date.UTC(2027, 0, 4, 14), Date.UTC(2027, 0, 7, 14), Date.UTC(2027, 0, 11, 14)];
let routine: Routine = {
  id: "library-digest", botId: "gallery", name: fr ? "Résumé des prêts de la bibliothèque" : "Library loans digest",
  prompt: "Summarize the week's library loans.", enabled: true, target: "bot", runOn: "maus", durationMinutes: 5,
  schedule: { type: "daily", time: "09:00", weekdays: [1, 4] },
  nextRunAt: dates[0]!, updatedAt: 1, createdAt: 1, canEdit: true, canRun: true,
};

const row: Message = {
  id: "gallery-routine", kind: "text", role: "bot", at: 1,
  text: `${routine.name}\n${summary}`,
  widget: { v: 1, root: { type: "Card", id: "n0", title: routine.name, caption: summary }, routineScheduleId: routine.id },
};
const confirmRow: Message = {
  ...row,
  kind: "options",
  card: {
    title: "Schedule routine", subtitle: row.text ?? summary, answered: "allow", options: [],
    requestId: "gallery", tool: "schedule_routine",
    routineRequest: {
      version: 1, requestId: "gallery", botId: "gallery", threadId: "gallery", createdAt: 1, resultId: routine.id,
      operation: { action: "create", routine: { name: routine.name, instructions: routine.prompt, schedule: routine.schedule, runOn: "maus", durationMinutes: 5 } },
    },
  },
};

const fetchFromGallery = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input.toString() : input.url, location.href);
  if (url.pathname !== `/api/routines/${routine.id}`) return fetchFromGallery(input, init);
  if (init?.method === "PATCH") {
    const { enabled } = JSON.parse(String(init.body)) as { enabled: boolean };
    routine = { ...routine, enabled, updatedAt: routine.updatedAt + 1, nextRunAt: enabled ? dates[0]! : null };
    return Response.json({ routine });
  }
  return Response.json({ routine, summary, dates: routine.enabled ? dates : [], timeZone });
};

export function RoutineScheduleGallery() {
  const [listed, setListed] = useState(routine);
  const [outcome, setOutcome] = useState("");
  const dispatch = (action: Action) => {
    if (action.type === "routinePatched") setListed(action.routine);
    if (action.type === "showRoutines" && action.editRoutineId === routine.id) setOutcome(fr ? "Éditeur demandé" : "Editor requested");
    if (action.type === "runRoutine" && action.routineId === routine.id) {
      setOutcome(fr ? "Exécution demandée" : "Run requested");
      action.onSettled?.();
    }
  };
  const store = { state: { ...initialState, routines: [listed] }, dispatch } as ReturnType<typeof useStore>;
  return (
    <BotEditorStore value={store}>
      <section className="bg-app p-4 text-ink sm:p-8">
        <div className="mx-auto flex max-w-3xl flex-col gap-4">
          <div className="max-w-[85%] self-end rounded-2xl bg-card px-4 py-2.5 text-sm">
            {fr ? "Montre-moi l’horaire du résumé des prêts de la bibliothèque." : "Show me the schedule for the library loans digest."}
          </div>
          {params.has("confirmed")
            ? <ApprovalCard message={confirmRow} threadId="gallery" />
            : <WidgetMessage message={params.has("text") ? { ...row, widget: undefined } : row} botId="gallery" />}
          <output className="text-sm text-ink-secondary">{outcome}</output>
        </div>
      </section>
    </BotEditorStore>
  );
}
