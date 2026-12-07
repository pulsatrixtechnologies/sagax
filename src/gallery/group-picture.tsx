/** A group's own picture (M-20261207-033, #6664): the real sidebar
 * (AppSidebar), the real group conversation (GroupView) and its panel open
 * beside it, on a synthetic store. A group of people with no bot is open; a
 * group of bots sits under it in the sidebar. Every name is synthetic, the
 * server is a fetch stub, and the picture's bytes come from the capture
 * script (scripts/capture/group-picture.mjs). Not shipped in the app.
 * ?skin=<id>&lang=en|fr&picture=0|1&owner=0|1 */
import { StrictMode, useCallback, useMemo, useReducer, useState } from "react";
import { createRoot } from "react-dom/client";

import { AppSidebar } from "../components/AppSidebar";
import { GroupView } from "../components/GroupView";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type Group, type Message } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
const lang = params.get("lang") ?? "en";
await loadLocale(lang);
const fr = lang === "fr";
try {
  localStorage.setItem("omb-sidebar-width-v2", "280");
} catch {
  // the defaults still render
}

const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (url.pathname === "/api/config") return reply({ profile: { name: "Alex Example" } });
  if (url.pathname.startsWith("/api/")) return reply({});
  return realFetch(input, init);
};
(window as unknown as { EventSource: unknown }).EventSource = class {
  onmessage = null; onerror = null; onopen = null; readyState = 0;
  addEventListener() {} removeEventListener() {} close() {}
};

const at = Date.UTC(2026, 11, 1, 14, 0);
const line = (id: string, text: string, minute: number, sender?: { id: string; name: string }): Message =>
  ({ id, role: "user", kind: "text", text, at: at + minute * 60_000, ...(sender ? { sender } : {}) }) as Message;
const bot = (id: string, name: string, color: string, shape: string): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", notifications: true, color, unread: false,
  modelSelection: { instanceId: "gallery", model: "m" }, messages: [], tasks: [], mascotLook: { character: "shape", shape },
} as unknown as Bot);
const osprey = bot("osprey", "Osprey", "green", "pumpkin");
const wren = bot("wren", "Wren", "purple", "cat");

const crew: Group = {
  id: "crew", threadId: "t-crew", name: fr ? "Équipe terrain" : "Field crew", memberIds: [], humanIds: ["pr_viewer", "pr_ada", "pr_ben"],
  defaultResponder: { kind: "everyone" }, bulletin: "", unread: false, createdAt: at,
  tasks: [{ threadId: "t-crew", title: fr ? "Général" : "General", createdAt: at, updatedAt: at + 6 * 60_000 }],
  messages: [
    line("c1", fr ? "On se rejoint à 9 h au chantier nord." : "We meet at 9 at the north site.", 1, { id: "pr_ada", name: "Ada" }),
    line("c2", fr ? "Parfait, j'apporte les plans." : "Great, I will bring the plans.", 4),
  ],
  ...(params.get("picture") === "1" ? { avatarUrl: "/api/attachments/gallery-crew.png" } : {}),
  // ?owner=0: someone else owns it, so the viewer sees the picture with nothing to click
  ...(params.get("owner") === "0" ? { ownerId: "pr_ada" } : {}),
} as Group;
const ops: Group = {
  id: "ops", threadId: "t-ops", name: fr ? "Opérations" : "Operations", memberIds: ["osprey", "wren"], humanIds: [],
  defaultResponder: { kind: "everyone" }, bulletin: "", unread: false, createdAt: at, messages: [],
  tasks: [{ threadId: "t-ops", title: fr ? "Général" : "General", createdAt: at, updatedAt: at }],
} as Group;

const start: AppState = {
  ...initialState,
  connected: true,
  hydrated: true,
  activeView: "chat",
  selectedId: "crew",
  settingsOpen: params.get("panel") !== "0",
  config: { profile: { name: "Alex Example" }, viewer: { actorId: "pr_viewer" } } as unknown as AppState["config"],
  bots: [osprey, wren],
  groups: [crew, ops],
  sections: [],
  instances: [{ instanceId: "gallery", driverKind: "codex", displayName: "Gallery", snapshot: { state: "available" }, models: { options: [{ id: "m", label: "Gallery model" }] } }] as unknown as AppState["instances"],
} as AppState;

function galleryReducer(state: AppState, action: Action): AppState {
  // the panel's own patch lands here as on a client: the server's frame is not needed to see it
  try { return reducer(state, action); } catch { return state; }
}

function Gallery() {
  const [state, apply] = useReducer(galleryReducer, start);
  const dispatch = useCallback((action: Action) => apply(action), []);
  const value = useMemo(() => ({ state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} }), [state, dispatch]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const group = state.groups.find((entry) => entry.id === state.selectedId) ?? state.groups[0]!;
  return (
    <BotEditorStore value={value as never}>
      <div className="flex h-dvh flex-col" data-app-shell="">
        <div className="app-shell-row relative flex min-h-0 flex-1">
          <AppSidebar drawerOpen={drawerOpen} onDrawerOpenChange={setDrawerOpen} composeOpen={false} onCompose={() => {}} />
          <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col" data-sidebar-follower="">
            <GroupView group={group} />
          </div>
        </div>
      </div>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
);
