/** Gallery for screenshots: the end of a session that worked on a screen,
 * through the real ChatView (#9883). The turn's final capture sits in the
 * thread as one row with its thumbnail; clicking the row opens the full
 * image in the viewer. The image route answers a generated picture, so no
 * server beyond the gallery's own Vite is needed.
 * Not shipped. ?skin=<id>&lang=<code> */
import { StrictMode, useCallback, useMemo, useReducer } from "react";
import { createRoot } from "react-dom/client";

import { ChatView } from "../components/ChatView";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type InstanceInfo, type Message } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");

const start = Date.now() - 60_000;
const user = (id: string, at: number, text: string): Message => ({ id, role: "user", kind: "text", at, text }) as Message;
const say = (id: string, at: number, text: string): Message => ({ id, role: "bot", kind: "text", at, text, turnTerminal: true }) as Message;
/** The turn's settled final capture: one row, its thumbnail opens the viewer. */
const finalCapture = (at: number): Message =>
  ({ id: "final-1", role: "bot", kind: "screen", requested: true, hasImage: true, mime: "image/png", at }) as Message;

const messages: Message[] = [
  user("u", start, "Set up the invoice folder on your computer and tell me when it is done."),
  say("a", start + 4_000, "Done. The invoice folder is set up and shared read-only."),
  finalCapture(start + 5_000),
];
messages.forEach((message, i) => { message.parentId = i > 0 ? messages[i - 1]!.id : null; });

const self = { id: "scout", name: "Scout", color: "violet" } as const;
const owner: Bot = {
  id: self.id, threadId: `${self.id}-thread`, name: self.name, title: "", description: "", color: self.color,
  notifications: true, unread: false, busy: false, messages, activeLeafId: messages.at(-1)?.id,
  modelSelection: { instanceId: "gallery", model: "m" },
} as Bot;
const startState: AppState = {
  ...initialState,
  connected: true,
  selectedId: self.id,
  bots: [owner],
  instances: [{ instanceId: "gallery", driverKind: "codex", displayName: "Gallery", snapshot: { state: "available" }, models: { options: [{ id: "m", label: "Gallery model" }] } } as unknown as InstanceInfo],
};

/** The capture script answers the image route with the mock desktop picture;
 * the other API calls stay inert here. */
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (url.pathname.startsWith("/api/")) return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  return realFetch(input, init);
};

function Gallery() {
  const [current, apply] = useReducer(reducer, startState);
  const dispatch = useCallback((action: Action) => apply(action), []);
  const value = useMemo(() => ({ state: current, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} }), [current, dispatch]);
  const bot = current.bots.find((entry) => entry.id === self.id)!;
  return (
    <BotEditorStore value={value as never}>
      <div data-gallery-session-final="" className="flex h-dvh w-full overflow-hidden bg-app">
        <ChatView bot={bot} />
      </div>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
);