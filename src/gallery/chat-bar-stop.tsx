/** The chat bar while a turn runs (#6316), the real ChatView with no server:
 * the model chip names the model only and its tooltip the provider and the
 * account (M-20261204-023); the activity line above the bar holds the small
 * Stop, shown on hover or keyboard focus, always on a touch screen
 * (D-20261204-015). Two synthetic Claude accounts so the menu names them.
 * &stream=1: the reply streams as its bubble, the line steps aside and its
 * Stop keeps its place. Every name and address is synthetic. Not shipped.
 * ?skin=<id>&lang=en|fr&idle=1&stream=1 */
import { StrictMode, useCallback, useMemo, useReducer } from "react";
import { createRoot } from "react-dom/client";

import { ChatView } from "../components/ChatView";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, StreamingPreview, type Action, type AppState, type Bot, type InstanceInfo, type Message } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
const lang = params.get("lang") ?? "en";
await loadLocale(lang);
const fr = lang === "fr";
const busy = params.get("idle") !== "1";
const streamed = params.get("stream") === "1";

const NOW = Date.now();
const say = (en: string, fren: string) => (fr ? fren : en);
const account = (instanceId: string, email: string): InstanceInfo => ({
  instanceId, displayName: email, driverKind: "claudeAgent", access: "subscription",
  snapshot: { state: "available", authenticated: true, account: { email } },
  models: { default: "claude-opus-5-5", options: [
    { id: "claude-opus-5-5", label: "Claude Opus 5.5", contextWindow: 1_000_000 },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", contextWindow: 1_000_000 },
  ] },
  capabilities: { effortLevels: ["low", "medium", "high"] },
} as unknown as InstanceInfo);
const instances = [account("claude-personal", "ada@example.test"), account("claude-team", "ada.team@example.test")];

const rows: Message[] = [
  { id: "u1", role: "user", kind: "text", at: NOW - 600_000, text: say("Hi, are you there?", "Salut, es-tu là?") },
  { id: "a1", role: "bot", kind: "text", at: NOW - 598_000, turnId: "e", turnTerminal: true, text: say("Yes, what can I do for you?", "Oui, qu'est-ce que je peux faire pour toi?") },
  { id: "u2", role: "user", kind: "text", at: NOW - 8_000, text: say("Summarize ticket 1042 and tell me what to do with it.", "Résume le billet 1042 et dis-moi quoi en faire.") },
] as Message[];
rows.forEach((message, i) => { message.parentId = i > 0 ? rows[i - 1]!.id : null; });

const self: Bot = {
  id: "reviewer", threadId: "reviewer-thread", name: "Reviewer", title: "", description: "", color: "violet",
  notifications: true, unread: false, modelSelection: { instanceId: "claude-team", model: "claude-opus-5-5" },
  busy, turnStartedAt: busy ? NOW - 8_000 : undefined, messages: rows, activeLeafId: rows.at(-1)?.id,
} as unknown as Bot;
const startState: AppState = {
  ...initialState,
  connected: true,
  hydrated: true,
  config: { features: { showToolCalls: false } } as AppState["config"],
  selectedId: self.id,
  bots: [self],
  instances,
};

const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (url.pathname === "/api/instances") return new Response(JSON.stringify({ instances }), { status: 200, headers: { "content-type": "application/json" } });
  if (url.pathname.startsWith("/api/")) return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  return realFetch(input, init);
};

// the reply as it is written (&stream=1)
const STREAMING = say(
  "Ticket 1042: the printer on the second floor has failed three times since Monday. Two of its notes repeat ticket 1040,",
  "Billet 1042 : l'imprimante du 2e étage a fait défaut trois fois depuis lundi. Deux de ses notes reprennent le billet 1040,",
);

// the capture reads what Stop sends: the interrupt reaches no server here
const sent: Action[] = [];
(window as unknown as { __sent: Action[] }).__sent = sent;
function galleryReducer(current: AppState, action: Action): AppState {
  try {
    return reducer(current, action);
  } catch {
    return current;
  }
}

function Gallery() {
  const [current, apply] = useReducer(galleryReducer, startState);
  const dispatch = useCallback((action: Action) => {
    sent.push(action);
    apply(action);
  }, []);
  const value = useMemo(() => ({ state: current, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} }), [current, dispatch]);
  const bot = current.bots.find((entry) => entry.id === self.id)!;
  const live = useMemo(() => (streamed ? { [self.threadId]: STREAMING } : {}), []);
  return (
    <BotEditorStore value={value as never}>
      <StreamingPreview streaming={live}>
        <div data-gallery-chat-bar-stop="" className="flex h-dvh w-full overflow-hidden bg-app">
          <ChatView bot={bot} />
        </div>
      </StreamingPreview>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);
