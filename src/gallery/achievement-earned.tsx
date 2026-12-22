/** Isolated gallery for headless captures of the earned notification (my
 * profile v2, lot 7, M-20261207-036): the banner centred at three quarters of
 * the window, in each of the four tiers, over a conversation and over My
 * profile. The real ChatView, My profile and AchievementToaster; the unlock
 * arrives once the page is up, the way the live frame delivers it. The page
 * answers its own /api calls. Fictional data only. Not shipped in the app.
 * Captured by scripts/capture/achievement-earned.mjs.
 * ?back=chat|profile &achievement=<id> &skin=<id> &lang=<code> */
import { StrictMode, useCallback, useEffect, useMemo, useReducer, useState } from "react";
import { createRoot } from "react-dom/client";

import { ACHIEVEMENTS } from "../../shared/achievements-catalog";
import { levelFor, type AchievementSnapshot } from "../../shared/achievements";
import { AchievementToaster } from "../components/achievements/AchievementToaster";
import { ChatView } from "../components/ChatView";
import { MyProfileHost } from "../components/my-profile/MyProfileHost";
import { SettingsModal } from "../components/SettingsModal";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type InstanceInfo, type Message } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
document.documentElement.lang = params.get("lang") ?? "en";
await loadLocale(params.get("lang") ?? "en");
const back = params.get("back");
const over = back === "profile" ? "profile" : back === "settings" ? "settings" : "chat";
const achievementId = params.get("achievement") ?? "first-words";

const NOW = Date.now();
const DAY = 86_400_000;

/* ---- a person with a real record, so the banner names a real unlock ---- */
const unlocked = new Set(ACHIEVEMENTS.filter((item) => !item.hidden).slice(0, 40).map((item) => item.id));
const points = ACHIEVEMENTS.filter((item) => unlocked.has(item.id)).reduce((sum, item) => sum + item.points, 0);
const snapshot: AchievementSnapshot = {
  points,
  maxPoints: ACHIEVEMENTS.reduce((sum, item) => sum + item.points, 0),
  level: levelFor(points),
  unlockedCount: unlocked.size,
  count: ACHIEVEMENTS.length,
  streak: 6,
  rewards: [],
  recent: ["hello-bot"],
  items: ACHIEVEMENTS.map((item, index) => ({
    id: item.id,
    current: unlocked.has(item.id) ? 1 : index % 4 === 0 ? 3 : 0,
    target: index % 4 === 0 ? 5 : 1,
    ...(unlocked.has(item.id) ? { unlockedAt: NOW - 3 * DAY } : {}),
  })),
  settings: { showPoints: true, showTitle: true, toasts: true, native: false, public: true },
};
const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (url.pathname === "/api/me/achievements") return reply(snapshot);
  if (url.pathname.startsWith("/api/me/achievements/")) return reply({ ok: true });
  if (url.pathname.startsWith("/api/")) return reply({});
  return realFetch(input, init);
};

/* ---- a conversation behind the banner, for the over-chat capture ---- */
const chatMessages: Message[] = [];
let stamp = 0;
const say = (message: Omit<Message, "at" | "parentId">) => {
  stamp += 7;
  chatMessages.push({ ...message, at: NOW - 600_000 + stamp * 1000, parentId: chatMessages.at(-1)?.id } as Message);
};
say({ id: "u0", role: "user", kind: "text", text: "Can you check the backup runs and close the ones that succeeded?" });
say({ id: "t0", role: "bot", kind: "activity", tool: { name: "Search tickets", ok: true } });
say({
  id: "b0", role: "bot", kind: "text",
  text: "Done: the four backup runs of the week all succeeded, and #1042 and #1043 are closed. The next run is scheduled for tonight.",
} as Omit<Message, "at" | "parentId">);
const scout: Bot = {
  id: "scout", threadId: "scout-thread", name: "Scout", title: "", description: "", color: "green",
  notifications: true, unread: false, messages: chatMessages, activeLeafId: "b0",
  modelSelection: { instanceId: "gallery", model: "m" },
} as Bot;
const chatStart: AppState = {
  ...initialState,
  connected: true,
  hydrated: true,
  config: { features: { showToolCalls: true } } as AppState["config"],
  selectedId: scout.id,
  bots: [scout],
  instances: [{ instanceId: "gallery", driverKind: "codex", displayName: "Gallery", snapshot: { state: "available" }, models: { options: [{ id: "m", label: "Gallery model" }] } } as unknown as InstanceInfo],
};

/* ---- My profile behind the banner, for the over-profile capture ---- */
const profileStart: AppState = reducer({
  ...initialState,
  connected: true,
  hydrated: true,
  config: {
    ...initialState.config,
    profile: { name: "Sam Rivera", email: "sam@example.com" },
    viewer: { principalId: "pr_viewer", name: "Sam Rivera" },
  } as unknown as AppState["config"],
}, { type: "showProfile" });

/* ---- Settings open behind the banner, for the over-settings capture (#10013) ---- */
const settingsStart: AppState = reducer({
  ...initialState,
  connected: true,
  hydrated: true,
  config: {
    ...initialState.config,
    profile: { name: "Sam Rivera", email: "sam@example.com" },
    viewer: { principalId: "pr_viewer", name: "Sam Rivera" },
  } as unknown as AppState["config"],
  selectedId: scout.id,
  bots: [scout],
}, { type: "toggleAppSettings", open: true, section: "general" });

const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

/** The same call the server's live frame makes: the unlock, once, after the page is up. The snapshot loads first, so the banner has its record to name. */
function useDeliveredUnlock(ready: boolean): void {
  useEffect(() => {
    if (!ready) return;
    const item = ACHIEVEMENTS.find((candidate) => candidate.id === achievementId);
    if (!item) return;
    let live = true;
    void import("../lib/achievements").then(({ loadAchievements, receiveAchievementsFrame }) => {
      if (!live) return;
      void loadAchievements().then(() => {
        if (!live) return;
        receiveAchievementsFrame({ unlocked: [{ id: item.id, points: item.points, unlockedAt: Date.now() }] });
      });
    });
    return () => { live = false; };
  }, [ready]);
}

function ChatGallery() {
  const [state, apply] = useReducer(reducer, chatStart);
  const dispatch = useCallback((action: Action) => apply(action), []);
  const value = useMemo(() => ({ state, dispatch, ...commands }), [state, dispatch]);
  const [ready, setReady] = useState(false);
  useDeliveredUnlock(ready);
  useEffect(() => { const timer = setTimeout(() => setReady(true), 500); return () => clearTimeout(timer); }, []);
  return (
    <BotEditorStore value={value}>
      <div data-gallery-earned="chat" className="relative h-dvh w-full overflow-hidden bg-app text-ink">
        <ChatView bot={scout} />
        <AchievementToaster />
      </div>
    </BotEditorStore>
  );
}

function ProfileGallery() {
  const [state, apply] = useReducer(reducer, profileStart);
  const dispatch = useCallback((action: Action) => apply(action), []);
  const value = useMemo(() => ({ state, dispatch, ...commands }), [state, dispatch]);
  const [ready, setReady] = useState(false);
  useDeliveredUnlock(ready);
  useEffect(() => { const timer = setTimeout(() => setReady(true), 500); return () => clearTimeout(timer); }, []);
  return (
    <BotEditorStore value={value}>
      <div data-gallery-earned="profile" className="app-content-frame relative flex h-dvh min-w-0 bg-app text-ink">
        <MyProfileHost organization={false} onRoutinesBack={() => {}} onOpenRoom={() => {}} />
        <AchievementToaster />
      </div>
    </BotEditorStore>
  );
}

function SettingsGallery() {
  const [state, apply] = useReducer(reducer, settingsStart);
  const dispatch = useCallback((action: Action) => apply(action), []);
  const value = useMemo(() => ({ state, dispatch, ...commands }), [state, dispatch]);
  const [ready, setReady] = useState(false);
  useDeliveredUnlock(ready);
  useEffect(() => { const timer = setTimeout(() => setReady(true), 500); return () => clearTimeout(timer); }, []);
  return (
    <BotEditorStore value={value}>
      <div data-gallery-earned="settings" className="relative h-dvh w-full overflow-hidden bg-app text-ink">
        <ChatView bot={scout} />
        <SettingsModal />
        <AchievementToaster />
      </div>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {over === "profile" ? <ProfileGallery /> : over === "settings" ? <SettingsGallery /> : <ChatGallery />}
  </StrictMode>,
);