/** Gallery for the Customize mode on pages made of blocks (#11443), driven by
 * scripts/testing/customize-blocks-ui.e2e.test.ts: the real pages, the real
 * mode, synthetic data. Not shipped in the app.
 * ?page=achievements|sync &layout=<id>&lang=<code>&skin=<id> */
import { useCallback, useMemo, useReducer } from "react";
import { createRoot } from "react-dom/client";
import { ACHIEVEMENTS } from "../../shared/achievements-catalog";
import { levelFor, type AchievementSnapshot } from "../../shared/achievements";
import { ConfirmProvider } from "../components/ConfirmProvider";
import { MyProfileHost } from "../components/my-profile/MyProfileHost";
import { PublishedPagesPage } from "../components/PublishedPagesPage";
import { UiCustomizeChrome, UiCustomizeContextMenu, UiCustomizeProvider } from "../components/ui-customize";
import { loadLocale } from "../lib/i18n";
import { applyInterfacePreset } from "../lib/interface-presets";
import { applySkin, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot } from "../state/store";
import "../styles.css";

Object.assign(globalThis, { __APP_VERSION__: "0.8.190", __BASE_VERSION__: "0.26.0" });

const params = new URLSearchParams(location.search);
const view = params.get("page") ?? "achievements";
applyInterfacePreset((["grok", "claude", "dots"] as const).find((id) => id === params.get("layout")) ?? "sagax");
applySkin((params.get("skin") ?? "pulsatrix-light") as SkinId);
document.documentElement.lang = params.get("lang") ?? "en";
await loadLocale(document.documentElement.lang);

const unlocked = new Set(ACHIEVEMENTS.filter((item) => !item.hidden).slice(0, 40).map((item) => item.id));
const points = ACHIEVEMENTS.filter((item) => unlocked.has(item.id)).reduce((sum, item) => sum + item.points, 0);
const snapshot: AchievementSnapshot = {
  points, maxPoints: ACHIEVEMENTS.reduce((sum, item) => sum + item.points, 0), level: levelFor(points),
  unlockedCount: unlocked.size, count: ACHIEVEMENTS.length, streak: 6, rewards: [], recent: [...unlocked].slice(-4),
  items: ACHIEVEMENTS.map((item) => ({ id: item.id, current: unlocked.has(item.id) ? 1 : 0, target: 1, ...(unlocked.has(item.id) ? { unlockedAt: Date.UTC(2026, 9, 20) } : {}) })),
  settings: { showPoints: true, showTitle: true, toasts: true, native: false, public: false },
};
const page = (id: string, title: string) => ({
  id, title, status: "published", access: "private", expiresAt: null, currentVersion: 1, botId: "atlas", threadId: "t-atlas",
  createdAt: 1, updatedAt: 2, expired: false, versions: [],
});
const pages = [page("gardenPage1", "Garden plan"), page("readingPage", "Reading list")];
const sync = {
  repository: "example/pages", pages: { gardenPage1: { synced: true, includeRecords: false } }, conflicts: [],
  states: Object.fromEntries(pages.map(({ id }) => [id, { state: "local", error: null }])),
};
const answers: [RegExp, unknown][] = [
  [/\/api\/me\/achievements$/, snapshot], [/\/api\/me\/connections/, { github: { state: "connected", login: "ada" } }],
  [/\/api\/pages\/sync/, sync], [/\/api\/pages\/samples/, { samples: [] }], [/\/api\/pages\/policy/, { linkSharing: true, readerComments: true }],
  [/\/api\/pages/, { catalog: true, pages }],
];
const fetchAsset = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.href);
  if (!url.pathname.startsWith("/api/")) return fetchAsset(input, init);
  const answer = answers.find(([path]) => path.test(url.pathname))?.[1];
  return Response.json(answer ?? { live: [], doneToday: [], team: [], recent: [], items: [], tasks: [], setup: [], files: [], artifacts: [], routines: [], runs: [], subagents: [], launchedAgents: [] });
};
window.EventSource = class { close() {} addEventListener() {} removeEventListener() {} } as unknown as typeof EventSource;

const atlas = {
  id: "atlas", threadId: "t-atlas", name: "Atlas", title: "Studio", description: "", notifications: true, color: "teal", unread: false,
  messages: [], tasks: [], modelSelection: { instanceId: "x", model: "x" },
} as unknown as Bot;
const base = { ...initialState, connected: true, hydrated: true, bots: [atlas], selectedId: atlas.id,
  config: { features: { skillAuthoring: true }, profile: { name: "Ada" } } } as unknown as AppState;
const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

function Gallery() {
  const [state, apply] = useReducer(reducer, view === "achievements" ? reducer(base, { type: "showAchievements" }) : base);
  const dispatch = useCallback((action: Action) => apply(action), []);
  const value = useMemo(() => ({ state, dispatch, ...commands }), [state, dispatch]);
  return (
    <BotEditorStore value={value as never}>
      <div className="fixed inset-0 flex flex-col bg-app text-ink">
      <div className="relative flex min-h-0 flex-1">
      <div data-gallery-blocks="" className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col">
        {view === "sync" ? <PublishedPagesPage />
          : <MyProfileHost organization={false} onRoutinesBack={() => {}} onOpenRoom={() => {}} />}
      </div>
      </div>
      </div>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(
  <ConfirmProvider>
    <UiCustomizeProvider>
      <Gallery />
      <UiCustomizeChrome />
      <UiCustomizeContextMenu />
    </UiCustomizeProvider>
  </ConfirmProvider>,
);
