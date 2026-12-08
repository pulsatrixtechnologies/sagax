/** Isolated gallery of My profile's own page and its settings window (#6179; My profile v2, lot 1), for headless
 * captures beside the approved mock-up and the bot page: the banner with its gear and Close, the photo, the name with
 * its title, the figures, then the tabs (General: the level card, My team, My computers; Achievements; Routines;
 * Knowledge), their empty states, and the profile settings window (the card preview, Your card, When you unlock one).
 * Drawn through the profile's host with a real store, so the gear, the tabs, the pills and Escape go where they go in
 * the app. The page answers its own /api calls. Fictional data only. Not shipped in the app. Captured by
 * scripts/capture/my-profile.mjs.
 * ?view=profile|edit|achievements (edit: the settings window) &tab=general|achievements|routines|knowledge
 * &title=off (Show my title off) &data=full|empty|none (none: a server that keeps no achievements and has no summary
 * route) &banner=preset|image (a ready-made background, or a stored image with effects; absent: the default wash)
 * &showcase=full (one pinned achievement, one bot, one published app; a draft app stays out of the editor)
 * &org=1|0 (an organization server or not) &remote=1 (a remote client) &panel=bot|routine
 * (the existing side panel, on Activity or on one routine) &skin=<id> &lang=<code> */
import { StrictMode, useCallback, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";

import { ACHIEVEMENTS } from "../../shared/achievements-catalog";
import { levelFor, type AchievementSnapshot } from "../../shared/achievements";
import { isEmptyProfileCard, mergeProfileCard, type ProfileBanner, type ProfileCard, type ProfileCardPatch, type ProfileShowcase } from "../../shared/profile-card";
import type { ProfileSummary } from "../../shared/profile-summary";
import { BotSettingsDialog } from "../components/BotSettingsDialog";
import { ConfirmProvider } from "../components/ConfirmProvider";
import { PersonAvatar } from "../components/MessageAuthor";
import { MyProfileHost } from "../components/my-profile/MyProfileHost";
import { resetAchievementsForTests } from "../lib/achievements";
import { activeLocale, loadLocale } from "../lib/i18n";
import { isProfileTab } from "../lib/my-profile";
import type { Routine, RoutineRun } from "../lib/routines";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");
const fr = activeLocale().startsWith("fr");
const requestedView = params.get("view");
const view = requestedView === "edit" ? "profile-edit" : requestedView === "achievements" ? "achievements" : "profile";
const avatarMode = params.get("avatar");
// Solid squares so a headless capture shows a still and an animated file without a server. Fictional.
const STILL_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAGUlEQVR4nGNQTX79nxLMMGrAqAGjBgwXAwBTenIf6qOsqQAAAABJRU5ErkJggg==";
const ANIMATED_GIF = "data:image/gif;base64,R0lGODlhAQABAIAAAP8AAAAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==";
const tab = params.get("tab");
const data = params.get("data") ?? "full";
const organization = params.get("org") !== "0";
if (params.get("remote") === "1") (window as unknown as { ogb: unknown }).ogb = { remoteClient: { active: true } };

const now = Date.now();
const HOUR = 3_600_000;

/* ---- achievements: most unlocked, a streak, a chosen title; or a first day ---- */
const visible = ACHIEVEMENTS.filter((item) => !item.hidden);
const unlocked = new Set(data === "full" ? visible.slice(0, 69).map((item) => item.id) : []);
const points = ACHIEVEMENTS.filter((item) => unlocked.has(item.id)).reduce((sum, item) => sum + item.points, 0);
function galleryBanner(): ProfileBanner | undefined {
  const kind = params.get("banner");
  if (kind === "preset") return { bannerPreset: "waves" };
  if (kind === "image") return { bannerUrl: "/api/attachments/demo-wide.png", bannerZoom: 1.35, bannerFocusX: 0.35, bannerFocusY: 0.45, bannerEffects: { blur: true, grain: true, darken: true } };
  return undefined;
}
const banner = galleryBanner();
function galleryShowcase(): ProfileShowcase | undefined {
  if (params.get("showcase") !== "full" || data !== "full") return undefined;
  const first = visible.find((item) => unlocked.has(item.id));
  return { ...(first ? { achievements: [first.id] } : {}), botId: "nimbus", pageId: "page_desk01" };
}
const showcase = galleryShowcase();
const card: ProfileCard = {
  ...(banner ? { banner } : {}),
  ...(showcase ? { showcase } : {}),
  ...(avatarMode === "animated" ? { avatar: { animatedUrl: ANIMATED_GIF } } : {}),
};
const snapshot: AchievementSnapshot = {
  points,
  maxPoints: ACHIEVEMENTS.reduce((sum, item) => sum + item.points, 0),
  level: levelFor(points),
  unlockedCount: unlocked.size,
  count: ACHIEVEMENTS.length,
  streak: data === "full" ? 60 : 0,
  rewards: [],
  recent: [...unlocked].slice(-3).reverse(),
  items: ACHIEVEMENTS.map((item) => ({ id: item.id, current: unlocked.has(item.id) ? 1 : 0, target: 1, ...(unlocked.has(item.id) ? { unlockedAt: now - 3 * HOUR } : {}) })),
  settings: { showPoints: true, showTitle: params.get("title") !== "off", toasts: true, native: false, public: true, ...(data === "full" ? { title: "rookie" } : {}) },
  ...(Object.keys(card).length ? { card } : {}),
};

/* ---- bots, routines and their runs ---- */
const bot = (id: string, name: string, extra: Partial<Bot>): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", notifications: true, color: "green", unread: false,
  modelSelection: { instanceId: "gallery", model: "m", auto: true }, messages: [], tasks: [], ...extra,
} as Bot);
const bots: Bot[] = data !== "full" ? [] : [
  bot("ada", "Ada", { chiefOfStaff: true, activity: "working", color: "orange" }),
  bot("nimbus", "Nimbus", { title: fr ? "Recherche" : "Research", color: "blue", activity: "waiting-on-you", section: fr ? "Recherche" : "Research" }),
  bot("orion", "Orion", { color: "violet", section: fr ? "Recherche" : "Research" }),
  bot("pixel", "Pixel", { color: "pink", section: "Design" }),
] as Bot[];
const tomorrowAt8 = (() => { const date = new Date(now); date.setDate(date.getDate() + 1); date.setHours(8, 0, 0, 0); return date.getTime(); })();
const routine = (id: string, name: string, nextRunAt: number): Routine => ({
  id, name, prompt: "", target: "bot", botId: "ada", runOn: "local", enabled: true, durationMinutes: 15,
  schedule: { type: "daily", time: "08:00", weekdays: [1, 2, 3, 4, 5] }, nextRunAt, createdAt: now - 30 * 24 * HOUR, updatedAt: now,
} as unknown as Routine);
const routines: Routine[] = data !== "full" ? [] : [
  routine("r-brief", fr ? "Briefing du matin" : "Morning brief", tomorrowAt8),
  routine("r-check", fr ? "Vérification de midi" : "Midday check", tomorrowAt8 + 4 * HOUR),
];
// 70 runs over the week, the 51 newest succeeded; the newest is this morning's brief
const routineRuns: RoutineRun[] = data !== "full" ? [] : Array.from({ length: 70 }, (_, index) => ({
  id: `run-${index}`, routineId: index % 2 === 0 ? "r-brief" : "r-check", routineName: "", target: "bot", botId: "ada", runOn: "local", manual: false,
  scheduledFor: now - (index * 2 + 3) * HOUR, createdAt: now - (index * 2 + 3) * HOUR, status: index < 51 ? "completed" : "failed",
  ...(index < 6 && index % 2 === 0 ? { triggerSource: "webhook" as const, webhookId: "wh-brief" } : {}),
} as unknown as RoutineRun));
const webhooks = data !== "full" ? [] : [{
  id: "wh-brief", endpointId: "ep-brief", name: fr ? "Briefing entrant" : "Inbound brief", prompt: "", botId: "ada", routineId: "r-brief",
  runOn: "cloud" as const, enabled: true, createdAt: now - 20 * 24 * HOUR, updatedAt: now, deliveryCount: 12, lastReceivedAt: now - 2 * HOUR,
}];

/* ---- the person's own usage, for the Analytics tab (lot 13) ---- */
// Fictional figures: a month of the person's own turns, the hours their bots worked and each bot's share. A first
// day (data=empty) answers the route with nothing in it; a server from before it (data=none) answers no route.
const UTC_DAY = 86_400_000;
const usageTotal = data === "full" ? 1_284 : 0;
const usageByBot = data === "full" ? [
  { botId: "ada", botName: "Ada", turns: 486 },
  { botId: "nimbus", botName: "Nimbus", turns: 301 },
  { botId: "orion", botName: "Orion", turns: 214 },
] : [];
const usageHoursByBot = data === "full" ? [71.5, 38.25, 22.75] : [];
function usageAnswer(query: string): unknown {
  const params = new URLSearchParams(query);
  const from = Date.parse(`${params.get("from")}T00:00:00Z`);
  const to = Date.parse(`${params.get("to")}T00:00:00Z`);
  const days = Math.round((to - from) / UTC_DAY) + 1;
  if (!Number.isFinite(days) || days <= 0) return { from: "", to: "", groupBy: "day", groups: [], total: { turns: 0 }, billing: null };
  // the newest days carry more, so the chart is not flat
  const groups = Array.from({ length: days }, (_, offset) => {
    const at = from + (days - 1 - offset) * UTC_DAY;
    const key = new Date(at).toISOString().slice(0, 10);
    return { key: `day:${key}`, label: key, turns: usageTotal > 0 ? Math.round((usageTotal / days) * (0.4 + ((offset * 7) % 11) / 9)) : 0 };
  });
  return {
    from: new Date(from).toISOString(), to: new Date(to).toISOString(), groupBy: "day", groups,
    total: { turns: usageTotal },
    hoursSaved: data === "full" ? usageHoursByBot.reduce((sum, hours) => sum + hours, 0) : null,
    turnsByBot: usageByBot, hoursByBot: usageHoursByBot, billing: null,
  };
}

/* ---- what the page asks the server ---- */
const summary: ProfileSummary = {
  memory: data === "full" ? { notes: 128, proposals: 2, pinned: null } : { notes: 0, proposals: 0, pinned: null },
  computers: organization ? null : { devices: data === "full" ? [
    { name: "Demo notebook", kind: "computer", lastSeenAt: now - 60_000 },
    { name: "Demo phone", kind: "phone", lastSeenAt: now - 5 * HOUR },
    { name: "Demo tablet", kind: "phone", lastSeenAt: now - 26 * HOUR },
  ] : [] },
};
const PIN = "bot:ada|memory/release-checklist.md";
try {
  if (data === "full") localStorage.setItem("sagax.memory.pins", JSON.stringify([PIN]));
  else localStorage.removeItem("sagax.memory.pins");
} catch { /* a private window: no pin */ }
const device = (key: string, name: string, kind: "computer" | "phone", extra: object) => ({ key, name, kind, platform: kind === "phone" ? "ios" : "darwin", online: false, lastSeenAt: now - 5 * HOUR, access: kind === "phone" ? null : "always", current: false, desktopId: null, ...extra });
const answers: Array<[RegExp, () => unknown]> = [
  [/\/api\/me\/achievements$/, () => (data === "none" ? null : snapshot)],
  [/\/api\/pages$/, () => ({ pages: data === "full" ? [
    { id: "page_desk01", title: "Desk notes", status: "published", expired: false, expiresAt: null },
    { id: "page_draft1", title: "Draft notes", status: "draft", expired: false, expiresAt: null },
  ] : [] })],
  [/\/api\/me\/achievements\//, () => ({ ok: true })],
  [/\/api\/me\/profile-summary$/, () => (data === "none" ? null : summary)],
  [/\/api\/memory-manager\/sources$/, () => ({ sources: [{ id: "bot:ada", kind: "bot", name: fr ? "Mémoire d'Ada" : "Ada's memory", mayWrite: true, botId: "ada" }], perspicax: { available: false } })],
  [/\/api\/bots\/ada\/memory\/file$/, () => ({
    path: "memory/release-checklist.md", exists: true, hash: "release-checklist",
    text: fr ? "# Liste de vérification de version\n\n- Confirmer les tests." : "# Release checklist\n\n- Confirm the test results.",
  })],
  [/\/api\/bots\/ada\/memory$/, () => ({ botId: "ada", workspacePath: "", index: { bytes: 0 }, logs: [], topics: [{ path: "memory/release-checklist.md", name: fr ? "Liste de vérification de version.md" : "Release checklist.md", modifiedAt: now - 2 * HOUR }] })],
  [/\/api\/admin\/remote-sessions\/hosts$/, () => ({ available: true, hosts: data === "full" ? [{ hostId: "host-1", hostname: "demo-server", org: null, scope: "user", installedBy: null, enrolledAt: new Date(now - 90 * 24 * HOUR).toISOString(), expiresAt: new Date(now + 90 * 24 * HOUR).toISOString(), lastSeenAt: new Date(now - 20_000).toISOString(), revokedAt: null, state: "enrolled", os: "linux" }] : [] })],
  [/\/api\/bots\/[^/]+\/activity$/, () => ({ items: [], subagents: [], launchedAgents: [] })],
  [/\/api\/custom-rules$/, () => (data === "none" ? null : { rules: data === "full" ? [
    { id: "r-all", ownerId: "sam", when: "send the weekly note", behavior: "ask", botId: null, enabled: true, riskScope: [], createdAt: 1, updatedAt: 1, compiled: { recognized: true } },
    { id: "r-ada", ownerId: "sam", when: "delete a folder", behavior: "deny", botId: "ada", enabled: true, riskScope: [], createdAt: 2, updatedAt: 2 },
    { id: "r-org", ownerId: "sam", when: "pay an invoice", behavior: "deny", botId: null, org: true, enabled: true, riskScope: [], createdAt: 3, updatedAt: 3, compiled: { recognized: true } },
  ] : [], orgPolicy: { alwaysAllow: true }, products: [] })],
  [/\/api\/approval-rules$/, () => (data === "none" ? null : { rules: data === "full" ? [
    { id: "a-all", botId: null, tool: "bash", scope: {}, behavior: "ask", description: "Ask before a shell command" },
    { id: "a-ada", botId: "ada", tool: "bash", scope: {}, behavior: "allow", description: "Allow reading notes", botName: "Ada" },
  ] : [] })],
  [/\/api\/people\/[\w-]+\/library$/, () => (data === "none" ? null : { files: data === "full" ? [
    { id: "aaaaaaaaaaaaaaaaaaaaaaaa", messageId: "m1", source: "upload", path: "/x/notes.md", name: "notes.md", at: now - 60_000, size: 1200, available: true, threadId: "t-ops", groupId: "ops", groupName: "Design review" },
    { id: "bbbbbbbbbbbbbbbbbbbbbbbb", messageId: "m2", source: "written", path: "/x/brief.txt", name: "brief.txt", at: now - 120_000, size: 480, available: true, threadId: "t-nimbus", groupId: "nimbus", groupName: "Nimbus" },
  ] : [] })],
  [/\/api\/me\/skills-library$/, () => (data === "none" ? null : { skills: data === "full" ? [
    { name: "release-notes", description: "Draft a release note", source: "local-import", enabled: true, tags: [], version: null, importedAt: "2026-12-01T00:00:00.000Z", warnings: [], assignedBots: [{ id: "ada", name: "Ada" }] },
    { name: "standup", description: "Write the morning standup", source: "local-import", enabled: false, tags: [], version: null, importedAt: "2026-12-01T00:00:00.000Z", warnings: [], assignedBots: [] },
  ] : [] })],
  [/\/api\/mcp\/servers$/, () => ({ servers: [] })],
  [/\/api\/me\/plugins$/, () => ({ marketplaces: [], plugins: [], policy: { mode: "any" }, engine: { loadsPlugins: false }, canChange: true })],
  [/\/api\/plugins\/search$/, () => ({ featured: [] })],
  [/\/api\/marketplaces$/, () => ({ marketplaces: [], officialErrors: {} })],
  [/\/api\/me\/desktop-bridge$/, () => ({ connected: true, tunnel: false, desktops: [], workplace: { place: "computer", network: "all" }, activity: [], devices: data === "full" ? [
    device("studio", "Demo notebook", "computer", { online: true, current: true, lastSeenAt: now, desktopId: "d1" }),
    device("phone-1", "Demo phone", "phone", {}), device("phone-2", "Demo tablet", "phone", { platform: "ipados", lastSeenAt: now - 26 * HOUR }), device("phone-3", "Spare phone", "phone", { lastSeenAt: now - 50 * HOUR }),
  ] : [] })],
];
if (data !== "none") resetAchievementsForTests({ status: "ready", snapshot });
const original = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (!url.pathname.startsWith("/api/")) return original(input, init);
  // a saved setting or card comes back as the server keeps it, so the switches and the preview follow
  if (url.pathname === "/api/me/achievements/settings" && init?.method === "PUT") {
    const body = JSON.parse(String(init.body)) as { settings?: Partial<AchievementSnapshot["settings"]>; card?: ProfileCardPatch };
    if (body.settings) snapshot.settings = { ...snapshot.settings, ...body.settings };
    if (body.card) {
      const merged = mergeProfileCard(snapshot.card ?? {}, body.card);
      if (isEmptyProfileCard(merged)) delete snapshot.card;
      else snapshot.card = merged;
    }
    return new Response(JSON.stringify({ settings: snapshot.settings, ...(snapshot.card ? { card: snapshot.card } : {}) }), { headers: { "content-type": "application/json" } });
  }
  if (url.pathname === "/api/me/avatar") {
    return new Response(JSON.stringify({ ok: true, avatarUrl: init?.method === "DELETE" ? null : "/api/people/pr_viewer/avatar?v=2" }), { headers: { "content-type": "application/json" } });
  }
  // the Analytics tab's own usage: one answer per range the switch asks for
  if (url.pathname === "/api/me/usage") {
    const body = data === "none" ? null : usageAnswer(url.searchParams.toString());
    return new Response(JSON.stringify(body ?? { error: "no route: GET /api/me/usage" }), { status: body === null ? 404 : 200, headers: { "content-type": "application/json" } });
  }
  const body = answers.find(([path]) => path.test(url.pathname))?.[1]() ?? null;
  return new Response(JSON.stringify(body ?? { error: `no route: GET ${url.pathname}` }), { status: body === null ? 404 : 200, headers: { "content-type": "application/json" } });
};

const opened: AppState = reducer({
  ...initialState,
  connected: true,
  hydrated: true,
  bots,
  routines,
  routineRuns,
  webhooks,
  config: {
    ...initialState.config,
    profile: { name: "Sam Rivera", email: "sam@example.com", ...(avatarMode === "menu" || avatarMode === "still" || avatarMode === "animated" ? { avatarUrl: STILL_PNG } : {}) },
    viewer: { principalId: "pr_viewer", name: "Sam Rivera" },
  } as unknown as AppState["config"],
}, { type: "showProfile" });
// the tab first, then the view over it (the settings window opens over the tab on screen)
const onTab = isProfileTab(tab) ? reducer(opened, { type: "showProfileTab", tab }) : opened;
const shown: AppState = view === "profile" ? onTab : reducer(onTab, { type: "showProfile", view });
const panel = params.get("panel");
const start: AppState = panel === "routine"
  ? reducer(shown, { type: "openBotActivity", botId: "ada", itemId: "routine:r-brief" })
  : panel === "bot"
    ? reducer(reducer(shown, { type: "toggleSettings", open: true, botId: "ada" }), { type: "pickBotPanelTab", botId: "ada", tab: "activity" })
    : shown;

function Gallery() {
  const [state, setState] = useState(start);
  const dispatch = useCallback((action: Action) => setState((current) => reducer(current, action)), []);
  const value = useMemo(() => ({ state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} }), [state, dispatch]);
  const panelBot = state.settingsOpen ? state.bots.find((bot) => bot.id === state.selectedId) : undefined;
  return (
    <BotEditorStore value={value}>
      <ConfirmProvider>
      <div data-gallery-my-profile={state.activeView} className="flex h-screen bg-app text-ink">
        {/* the app's content frame, so a skin's card treatment shows as in the app */}
        <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col">
          <MyProfileHost organization={organization} onRoutinesBack={() => {}} onOpenRoom={() => {}} />
          {avatarMode === "animated" && (
            <span data-avatar-elsewhere="" className="absolute bottom-6 right-6 z-10 rounded-full ring-1 ring-hairline/60">
              <PersonAvatar avatarUrl={STILL_PNG} initials="SR" size={40} />
            </span>
          )}
        </div>
        {panelBot && <BotSettingsDialog bot={panelBot} />}
      </div>
      </ConfirmProvider>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);
