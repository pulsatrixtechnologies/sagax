/** The real ChatView during a voice call with its bot (#6317). While the
 * call bar is up it takes the name pill's place; reduced or idle, the
 * name returns. The lock stays on the right when threads are on.
 * ?skin=<id>&lang=en|fr&threads=1&phase=idle|live|reduced&name=Nova.
 * Synthetic names only. */
import { StrictMode, useCallback, useMemo, useReducer } from "react";
import { createRoot } from "react-dom/client";

import { ChatView } from "../components/ChatView";
import { loadLocale } from "../lib/i18n";
import { startCall } from "../lib/call";
import { setCallBarFolded } from "../lib/voice-mode/call-bar-fold";
import { publishLiveCall, type CallControls } from "../lib/voice-mode/live-call-store";
import type { CallState } from "../lib/voice-mode/call-machine";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { SHOW_THREADS_KEY } from "../lib/thread-preferences";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type InstanceInfo, type Message } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");
localStorage.setItem(SHOW_THREADS_KEY, params.get("threads") === "1" ? "1" : "0");
const phase = params.get("phase") === "idle" || params.get("phase") === "reduced" ? params.get("phase") : "live";
const botName = (params.get("name") ?? "Scout").trim().slice(0, 40) || "Scout";

const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (url.pathname.endsWith("/voice/status")) {
    return new Response(JSON.stringify({ provider: "xai", available: true, realtime: true }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (url.pathname.startsWith("/api/")) return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  return realFetch(input, init);
};

const at = Date.UTC(2026, 9, 31, 13, 0);
const messages: Message[] = [
  { id: "u1", role: "user", kind: "text", text: "Hello, are you there?", at } as Message,
  { id: "b1", role: "bot", kind: "text", text: "Yes, I am here.", at: at + 60_000, parentId: "u1" } as Message,
];
const bot: Bot = {
  id: "scout", threadId: "scout-thread", name: botName, title: "Desk", description: "", color: "green",
  notifications: true, unread: false, busy: false, messages, activeLeafId: "b1",
  modelSelection: { instanceId: "gallery", model: "m" },
  tasks: [{ threadId: "scout-thread", title: "Main", createdAt: at, busy: false, activity: "idle", unread: false, modelSelection: { instanceId: "gallery", model: "m" }, approvalMode: "ask" }],
} as Bot;
const start: AppState = {
  ...initialState, connected: true, selectedId: "scout", bots: [bot],
  instances: [{ instanceId: "gallery", driverKind: "codex", displayName: "Gallery", snapshot: { state: "available" }, models: { options: [{ id: "m", label: "Gallery model" }] } } as unknown as InstanceInfo],
};

const callState: CallState = { phase: "listening", muted: false, botBusy: false, botAudible: false, ducked: false, duplex: false, backgroundWork: false };
const controls = {
  analysers: { mic: null, bot: null }, enrolled: false, current: callState,
  setMuted() {}, pushToTalk() {}, interrupt() {}, hold() {}, resume() {}, enroll: async () => false, forgetVoice() {},
} as unknown as CallControls;
if (phase !== "idle") {
  startCall("scout");
  publishLiveCall({
    botId: "scout", call: controls, state: callState, realtime: true, startedAt: Date.now() - 20_000,
    heard: "", caption: "", note: null, notice: null, refusal: null, transcript: [], metrics: {}, retry() {},
  });
}
if (phase === "reduced") setCallBarFolded(true);

function galleryReducer(state: AppState, action: Action): AppState {
  try { return reducer(state, action); } catch { return state; }
}

function Gallery() {
  const [state, apply] = useReducer(galleryReducer, start);
  const dispatch = useCallback((action: Action) => apply(action), []);
  const value = useMemo(() => ({ state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} }), [state, dispatch]);
  return (
    <BotEditorStore value={value as never}>
      <div data-gallery-call-bar-gap="" className="flex h-dvh w-full overflow-hidden bg-app">
        <ChatView bot={state.bots[0]!} />
      </div>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);
