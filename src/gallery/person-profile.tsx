/** Isolated gallery of a person's right panel and their profile page (M-20261207-002, M-20261207-003,
 * D-20261207-003), for headless captures beside the bot panel they follow: the bot panel (the reference), a
 * colleague's panel, your own panel, a colleague's profile page and your own My profile. Drawn with a real store, so
 * the gear, the tabs and Close go where they go in the app; the page answers its own /api calls with the fields the
 * server gives a member about a colleague. Fictional data only. Not shipped in the app.
 * ?scene=bot|person|self|page|myprofile &tab=profile|library|achievements &skin=<id> &lang=<code> */
import { StrictMode, useCallback, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";

import { ACHIEVEMENTS } from "../../shared/achievements-catalog";
import { levelFor, type AchievementSnapshot } from "../../shared/achievements";
import { BotSettingsDialog } from "../components/BotSettingsDialog";
import { MyProfileHost } from "../components/my-profile/MyProfileHost";
import { PersonPanel } from "../components/PersonPanel";
import { activeLocale, loadLocale } from "../lib/i18n";
import { applyPresenceList } from "../lib/presence";
import { resetPersonLabelsForTests } from "../lib/person-labels";
import { resetPublicAchievementsForTests } from "../lib/public-achievements";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type Group } from "../state/store";
import "../styles.css";

Object.assign(globalThis, { __APP_VERSION__: "0.8.190", __BASE_VERSION__: "0.26.0" });

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");
const fr = activeLocale().startsWith("fr");
const scene = params.get("scene") ?? "person";
const tab = (params.get("tab") ?? "profile") as "profile" | "library" | "achievements";

const now = Date.now();
const HOUR = 3_600_000;
const VIEWER = "pr_sam";
const COLLEAGUE = "pr_camille";

/* ---- who is who: the directory a member reads ---- */
const directory = {
  people: [
    { principalId: COLLEAGUE, name: "Camille Rivard", login: "camille", email: "camille@example.test", role: "member", disabled: false, teams: [{ id: "t-support", manager: true }, { id: "t-research", manager: false }] },
    { principalId: VIEWER, name: "Sam Rivera", login: "sam", email: "sam@example.test", role: "member", disabled: false, teams: [{ id: "t-research", manager: false }] },
  ],
  teams: [{ id: "t-support", name: fr ? "Soutien" : "Support" }, { id: "t-research", name: fr ? "Recherche" : "Research" }],
  viewer: { principalId: VIEWER, orgRole: "member", managedTeamIds: [] },
};
applyPresenceList([{ principalId: COLLEAGUE, state: "online", lastSeenAt: now }, { principalId: VIEWER, state: "online", lastSeenAt: now }]);
resetPersonLabelsForTests({ [COLLEAGUE]: fr ? "Responsable du design" : "Design lead" });

/* ---- the public achievement cards ---- */
const visible = ACHIEVEMENTS.filter((item) => !item.hidden);
const card = (count: number) => {
  const unlocked = visible.slice(0, count).map((item, index) => ({ id: item.id, points: item.points, unlockedAt: now - (count - index) * 20 * HOUR }));
  const points = unlocked.reduce((sum, item) => sum + item.points, 0);
  return { points, level: levelFor(points).level, title: "rookie", unlocked };
};
resetPublicAchievementsForTests({ [COLLEAGUE]: card(14), [VIEWER]: card(9) });
const own = card(9);
const snapshot: AchievementSnapshot = {
  points: own.points, maxPoints: ACHIEVEMENTS.reduce((sum, item) => sum + item.points, 0), level: levelFor(own.points),
  unlockedCount: own.unlocked.length, count: ACHIEVEMENTS.length, streak: 4, rewards: [],
  recent: own.unlocked.map((item) => item.id).slice(-3).reverse(),
  items: ACHIEVEMENTS.map((item) => {
    const hit = own.unlocked.find((row) => row.id === item.id);
    return { id: item.id, current: hit ? 1 : 0, target: 1, ...(hit ? { unlockedAt: hit.unlockedAt } : {}) };
  }),
  settings: { showPoints: true, showTitle: true, toasts: true, native: false, public: true, title: "rookie" },
};

/* ---- bots: yours, and the colleague's ones shared with you ---- */
const bot = (id: string, name: string, extra: Partial<Bot>): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", notifications: true, color: "green", unread: false,
  modelSelection: { instanceId: "gallery", model: "m", auto: true }, messages: [], tasks: [], ...extra,
} as Bot);
const bots: Bot[] = [
  bot("osprey", "Osprey", { title: fr ? "Recherche" : "Research", ownerUserId: VIEWER, color: "green", mascotLook: { character: "shape" } as Bot["mascotLook"] }),
  bot("nimbus", "Nimbus", { title: fr ? "Maquettes et revues" : "Mock-ups and reviews", ownerUserId: COLLEAGUE, color: "blue" }),
  bot("pixel", "Pixel", { title: fr ? "Images de marque" : "Brand pictures", ownerUserId: COLLEAGUE, color: "pink" }),
];
const groups: Group[] = [
  { id: "g-design", threadId: "t-g-design", name: fr ? "Revue design" : "Design review", humanIds: [VIEWER, COLLEAGUE], memberIds: [], messages: [], unread: false } as unknown as Group,
];

/* ---- the files you share with the colleague ---- */
const file = (id: string, name: string, mime: string, hoursAgo: number) => ({
  id, messageId: `m-${id}`, source: "attachment", path: name, name, mime, at: now - hoursAgo * HOUR, size: 120_000, available: true,
  threadId: "t-g-design", groupId: "g-design", groupName: fr ? "Revue design" : "Design review",
});
const libraryFiles = [
  file("f1", fr ? "maquette-accueil.png" : "home-mockup.png", "image/png", 3),
  file("f2", fr ? "notes-de-revue.md" : "review-notes.md", "text/markdown", 26),
  file("f3", fr ? "palette-2027.pdf" : "palette-2027.pdf", "application/pdf", 80),
];

const answers: Array<[RegExp, () => unknown]> = [
  [/^\/api\/org$/, () => ({ org: { name: "Example", identity: { kind: "perspicax", issuer: "https://id.example.test" } }, link: { state: "ok" }, viewerRole: "member", settings: {} })],
  [/^\/api\/org\/directory$/, () => directory],
  [/^\/api\/org\/presence$/, () => ({ people: [{ principalId: COLLEAGUE, state: "online", lastSeenAt: now }] })],
  [/^\/api\/people\/labels$/, () => ({ labels: { [COLLEAGUE]: fr ? "Responsable du design" : "Design lead" } })],
  [/^\/api\/people\/[\w-]+\/library$/, () => ({ files: libraryFiles })],
  [/^\/api\/me\/achievements$/, () => snapshot],
  [/^\/api\/me\/profile-summary$/, () => ({ memory: { notes: 12, proposals: 0, pinned: null }, computers: null })],
  [/\/task-list/, () => ({ tasks: [] })],
  [/\/activity/, () => ({ items: [], subagents: [], launchedAgents: [] })],
  [/\/overview/, () => ({ setup: [] })],
  [/\/files/, () => ({ files: [] })],
  [/^\/api\/artifacts/, () => ({ artifacts: [] })],
  [/^\/api\/pages/, () => ({ pages: [] })],
];
const original = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (!url.pathname.startsWith("/api/")) return original(input, init);
  const body = answers.find(([path]) => path.test(url.pathname))?.[1]() ?? null;
  return new Response(JSON.stringify(body ?? { error: `no route: GET ${url.pathname}` }), { status: body === null ? 404 : 200, headers: { "content-type": "application/json" } });
};
(window as unknown as { EventSource: unknown }).EventSource = class { close() {} addEventListener() {} removeEventListener() {} onmessage = null; onerror = null; onopen = null; readyState = 0; };

const base: AppState = {
  ...initialState,
  connected: true,
  hydrated: true,
  bots,
  groups,
  selectedId: "osprey",
  routinesLoadState: "ready",
  config: {
    ...initialState.config,
    profile: { name: "Sam Rivera", email: "sam@example.test" },
    viewer: { principalId: VIEWER, name: "Sam Rivera", role: "member" },
  } as unknown as AppState["config"],
} as AppState;
const opening: Action | null = scene === "page" ? ({ type: "showProfile", personId: COLLEAGUE } as Action)
  : scene === "myprofile" ? { type: "showProfile" }
    : scene === "bot" ? { type: "toggleSettings", open: true }
      : { type: "openPersonPanel", personId: scene === "self" ? VIEWER : COLLEAGUE };
const start = opening ? reducer(base, opening) : base;

function Gallery() {
  const [state, setState] = useState(start);
  const dispatch = useCallback((action: Action) => setState((current) => reducer(current, action)), []);
  const value = useMemo(() => ({ state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} }), [state, dispatch]);
  const page = state.activeView === "profile";
  return (
    <BotEditorStore value={value as never}>
      <div data-gallery-scene={scene} data-gallery-view={state.activeView} className="flex h-screen bg-app text-ink">
        <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col">
          {page
            ? <MyProfileHost organization onRoutinesBack={() => {}} onOpenRoom={() => {}} />
            : <div className="min-w-0 flex-1 bg-panel p-6 text-[13px] text-ink-secondary">{fr ? "Conversation (galerie)" : "Conversation (gallery)"}</div>}
        </div>
        {!page && state.settingsOpen && <BotSettingsDialog bot={bots[0]!} />}
        {!page && state.personPanelId && <PersonPanel key={`${state.personPanelId}:${tab}`} personId={state.personPanelId} initialTab={tab} />}
      </div>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);
