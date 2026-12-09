import { createRoot } from "react-dom/client";
import { WidgetMessage } from "../components/widget/WidgetMessage";
import { loadLocale } from "../lib/i18n";
import { applySkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, type Message, type useStore } from "../state/store";
import { parseWidgetInput, widgetToText } from "../../shared/widget";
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

// The gallery answers the same POST in memory, with no running bot.
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input, location.href);
  if (url.pathname === "/api/bots/gallery/messages" && init?.method === "POST") {
    return Response.json({ ok: true, threadId: "gallery" }, { status: 202 });
  }
  return realFetch(input, init);
};
const store = {
  state: { bots: [] }, dispatch: () => {}, flushBotPatches: async () => null,
} as unknown as ReturnType<typeof useStore>;

createRoot(document.getElementById("root")!).render(
  <BotEditorStore value={store}>
    <div className="min-h-screen bg-app px-4 py-8 text-ink">
      <div data-gallery-suggestions className="mx-auto max-w-[622px] p-3">
        <WidgetMessage botId="gallery" threadId="gallery" message={message} />
      </div>
    </div>
  </BotEditorStore>,
);
