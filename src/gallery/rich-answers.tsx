import { createRoot } from "react-dom/client";
import { WidgetMessage } from "../components/widget/WidgetMessage";
import { loadLocale } from "../lib/i18n";
import { applySkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, type Message, type useStore } from "../state/store";
import { parseWidgetInput, widgetToText } from "../../shared/widget";
import { CODE_CHANGE_ACTION, CODE_CHANGE_PRESENTATION } from "../../shared/widget-code-change";
import { WIDGET_SAMPLES } from "../../shared/widget-samples";
import "../styles.css";

const params = new URLSearchParams(location.search);
const lang = params.get("lang") === "fr" ? "fr" : "en";
const skin = params.get("skin") as SkinId;
applySkin(SKIN_IDS.includes(skin) ? skin : "graphite");
await loadLocale(lang);
document.documentElement.lang = lang;

const french = {
  type: "Card",
  presentation: "suggestions",
  chips: [
    { label: "Trouve les tâches en retard", icon: "search" },
    { label: "Prépare une relance", icon: "mail" },
    { label: "Trouve les factures de plus de 500 $", icon: "document" },
  ],
  cards: [
    { label: "Résume le travail de la semaine", icon: "chart", description: "Travaux terminés et tâches à risque" },
    { label: "Prépare la réunion de planification", icon: "calendar", description: "Questions ouvertes et conflits d’horaire" },
  ],
};
const parsed = parseWidgetInput(lang === "fr" ? french : WIDGET_SAMPLES.suggestions);
if (!parsed.ok) throw new Error(parsed.error);

const message: Message = {
  role: "bot", kind: "text", id: "gallery-suggestions", at: 0,
  text: widgetToText(parsed.value), widget: { v: 1, root: parsed.value },
};

const caption = lang === "fr"
  ? "Les frais de retard étaient calculés sur la facture entière. Le calcul applique maintenant 2 % au solde dû et ignore les frais de moins de 1 $."
  : "The late fee was charged on the full invoice. Charge 2% of the remaining balance and skip fees under $1.";
const codePath = "src/billing/late-fee.ts";
const patch = [
  `diff --git a/${codePath} b/${codePath}`,
  `--- a/${codePath}`, `+++ b/${codePath}`,
  "@@ -14,4 +14,5 @@",
  " export function lateFee(invoice: Invoice): number {",
  "-  const fee = invoice.total * 0.02;",
  "-  return Math.round(fee * 100) / 100;",
  "+  const due = invoice.total - invoice.paid;",
  "+  const fee = due * 0.02;",
  "+  return fee < 1 ? 0 : Math.round(fee * 100) / 100;",
  " }", "",
].join("\n");
const action = { type: CODE_CHANGE_ACTION };
const codeRoot = parseWidgetInput({
  type: "Card", caption,
  confirm: { label: lang === "fr" ? "Appliquer" : "Apply", action },
  cancel: { label: lang === "fr" ? "Refuser" : "Reject", action },
});
if (!codeRoot.ok) throw new Error(codeRoot.error);
const proposal: Message = {
  role: "bot", kind: "text", id: "gallery-code-change", at: 0,
  text: `${lang === "fr" ? "Modification proposée" : "Proposed code change"} · ${codePath} (+3 / -2)\n${caption}`,
  widget: { v: 1, root: {
    ...codeRoot.value, presentation: CODE_CHANGE_PRESENTATION, path: codePath, patch, language: "TypeScript",
    applying: lang === "fr" ? "Application en cours…" : "Applying…",
  } },
};

// The gallery answers the same POST in memory, with no running bot.
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input, location.href);
  if (url.pathname === "/api/bots/gallery/messages" && init?.method === "POST") {
    const press = JSON.parse(String(init.body)).widgetAction;
    if (press?.messageId === proposal.id) {
      const applied = press.ref === "confirm";
      const label = lang === "fr"
        ? applied ? "Modification appliquée" : "Modification refusée"
        : applied ? "Code change applied" : "Code change rejected";
      const widgetMessage = { ...proposal, widget: {
        ...proposal.widget, settled: { ref: press.ref, tone: applied ? "confirm" : "cancel", label, at: Date.now() },
      } };
      return Response.json({ ok: true, threadId: "gallery", widgetMessage });
    }
    return Response.json({ ok: true, threadId: "gallery" }, { status: 202 });
  }
  return realFetch(input, init);
};
const store = {
  state: { bots: [] }, dispatch: () => {}, flushBotPatches: async () => null,
} as unknown as ReturnType<typeof useStore>;

const { RoutineScheduleGallery } = await import("./rich-routine-schedule");
const { QuizGallery } = await import("./rich-quiz");
const { ComparisonGallery } = await import("./rich-comparison");
const only = params.get("only");
createRoot(document.getElementById("root")!).render(
  <div className="min-h-screen bg-app">
    {only === "comparison" && <ComparisonGallery />}
    {only !== "routine" && only !== "quiz" && only !== "comparison" && (
      <BotEditorStore value={store}>
        <div className="bg-app px-4 py-8 text-ink">
          <div className="mx-auto max-w-[622px] space-y-6 p-3">
            <div data-gallery-suggestions><WidgetMessage botId="gallery" threadId="gallery" message={message} /></div>
            <div data-gallery-code-change><WidgetMessage botId="gallery" threadId="gallery" message={proposal} /></div>
          </div>
        </div>
      </BotEditorStore>
    )}
    {(!only || only === "routine") && <RoutineScheduleGallery />}
    {(!only || only === "quiz") && <QuizGallery />}
  </div>,
);
