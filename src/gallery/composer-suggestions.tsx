/** Isolated gallery for headless captures of the message-box suggestion
 * (M-20261216-012, lot L2b): the real ChatView with its composer, the
 * personalize switch on shows the newest reply's first suggestion in the
 * empty box, off keeps the chips under the reply.
 * ?lang=en|fr &theme=light|dark &off=1
 * Not shipped in the app. */
import { useMemo, useReducer } from "react";
import { createRoot } from "react-dom/client";
import { ChatView } from "../components/ChatView";
import { loadLocale } from "../lib/i18n";
import { PERSONALIZE_PREFERENCES } from "../lib/personalize-preferences";
import { applySkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type AppState, type Bot, type InstanceInfo, type Message } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const lang = params.get("lang") === "fr" ? "fr" : "en";
const fr = lang === "fr";
const theme = params.get("theme") === "dark" ? "pulsatrix" : "pulsatrix-light";
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && SKIN_IDS.includes(skinParam) ? skinParam : theme);
document.documentElement.lang = lang;
// the switch is the captured state: on shows the suggestion in the box,
// ?off=1 shows the chips under the reply as today
PERSONALIZE_PREFERENCES.find((entry) => entry.id === "composerSuggestions")!.choice.set(params.has("off") ? "off" : "on");
await loadLocale(lang);

const choices = fr
  ? ["Ajoute les 30 min au billet", "Ferme le billet", "Écris au client que c'est réglé"]
  : ["Log the 30 minutes on the ticket", "Close the ticket", "Tell the client it's fixed"];

const now = Date.now();
const messages: Message[] = [
  { id: "ask", role: "user", kind: "text", at: now - 2_000, parentId: null,
    text: fr ? "Le billet du Café des Lucioles, il en est où?" : "What's the status of the Firefly Café ticket?" },
  { id: "answer", role: "bot", kind: "text", at: now, parentId: "ask", turnId: "turn", turnTerminal: true, turnSucceeded: true,
    followUpSuggestions: choices,
    text: fr
      ? "Le billet **#48213** « Imprimante du 3e étage hors ligne » est en cours, assigné à Ada. Dernière note il y a 2 h : pilote réinstallé et page de test imprimée. Il reste 30 min de ce matin à saisir."
      : "Ticket **#48213**, “Third-floor printer offline,” is in progress and assigned to Ada. The last note was 2 hours ago: driver reinstalled and test page printed. There are 30 minutes from this morning left to log." },
];
const owner: Bot = {
  id: "nimbus", name: "Nimbus", title: fr ? "Répartition" : "Dispatch", description: "", color: "blue",
  threadId: "nimbus-chat", notifications: true, unread: false, messages, activeLeafId: "answer",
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