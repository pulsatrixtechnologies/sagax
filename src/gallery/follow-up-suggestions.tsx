import { useMemo, useReducer } from "react";
import { createRoot } from "react-dom/client";
import { ChatView } from "../components/ChatView";
import { followUpSuggestions } from "../lib/follow-up-preference";
import { loadLocale } from "../lib/i18n";
import { applySkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type AppState, type Bot, type InstanceInfo, type Message } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skin = params.get("skin") as SkinId;
const lang = params.get("lang") === "fr" ? "fr" : "en";
const fr = lang === "fr";
applySkin(SKIN_IDS.includes(skin) ? skin : "pulsatrix");
document.documentElement.lang = lang;
if (params.get("motion") === "off") document.documentElement.dataset.reducedMotion = "true";
if (params.get("suggestions") === "off") followUpSuggestions.set("off");
await loadLocale(lang);

// `long`: one short choice and two long ones. A choice is sent whole on a
// click, so its chip shows every word of it, on several lines when needed.
const longChoices = fr
  ? ["Ferme le billet",
    "Ajoute les 30 min de ce matin au billet, puis écris au client que l'imprimante du 3e étage fonctionne et que le billet sera fermé demain",
    "Ajoute les 30 min de ce matin au billet, puis écris au client que l'imprimante du 3e étage fonctionne et demande-lui de confirmer avant la fermeture"]
  : ["Close the ticket",
    "Log this morning's 30 minutes on the ticket, then tell the client the third-floor printer works and the ticket will be closed tomorrow",
    "Log this morning's 30 minutes on the ticket, then tell the client the third-floor printer works and ask them to confirm before it is closed"];
const choices = params.has("long") ? longChoices : fr
  ? ["Ajoute les 30 min au billet", "Ferme le billet", "Écris au client que c'est réglé"]
  : ["Log the 30 minutes on the ticket", "Close the ticket", "Tell the client it's fixed"];

const now = Date.now();
const messages: Message[] = [
  { id: "ask", role: "user", kind: "text", at: now - 2_000, parentId: null,
    text: fr ? "Le billet du Café des Lucioles, il en est où?" : "What's the status of the Firefly Café ticket?" },
  { id: "answer", role: "bot", kind: "text", at: now, parentId: "ask", turnId: "turn", turnTerminal: true, turnSucceeded: true,
    followUpSuggestions: params.has("without") ? undefined : choices,
    text: fr
      ? "Le billet **#48213** « Imprimante du 3e étage hors ligne » est en cours, assigné à Ada. Dernière note il y a 2 h : pilote réinstallé et page de test imprimée. Il reste 30 min de ce matin à saisir."
      : "Ticket **#48213**, “Third-floor printer offline,” is in progress and assigned to Ada. The last note was 2 hours ago: driver reinstalled and test page printed. There are 30 minutes from this morning left to log." },
];
const busy = params.has("running");
const owner: Bot = {
  id: "nimbus", name: "Nimbus", title: fr ? "Répartition" : "Dispatch", description: "", color: "blue",
  threadId: "nimbus-chat", notifications: true, unread: false, messages, activeLeafId: "answer", busy,
  modelSelection: { instanceId: "gallery", model: "demo" },
};
const engine = {
  instanceId: "gallery", driverKind: "codex", displayName: "Demo",
  snapshot: { state: "available" }, models: { options: [{ id: "demo", label: "Demo" }] },
} as unknown as InstanceInfo;
const start: AppState = { ...initialState, connected: true, bots: [owner], selectedId: owner.id, instances: [engine] };
const fetchPage = window.fetch.bind(window);
window.fetch = (input, init) => new URL(input instanceof Request ? input.url : String(input), location.href).pathname.startsWith("/api/")
  ? Promise.resolve(Response.json({}))
  : fetchPage(input, init);

function Gallery() {
  const [state, dispatch] = useReducer(reducer, start);
  const value = useMemo(() => ({ state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} }), [state]);
  return (
    <BotEditorStore value={value as never}>
      <main className="flex h-dvh w-full overflow-hidden bg-app"><ChatView bot={state.bots[0]!} /></main>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<Gallery />);
