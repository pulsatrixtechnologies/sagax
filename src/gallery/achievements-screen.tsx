/** Isolated gallery for headless screenshots of the Achievements page
 * (AchievementsScreen.tsx, one column since 2026-10-28) next to Settings
 * (SettingsModal.tsx), so the two can be compared. The
 * snapshot is answered here; the capture script
 * (scripts/capture/achievements-screen.mjs) answers the other /api calls.
 * Fictional data only. Not shipped in the app.
 * ?view=achievements|settings &category=<id> &skin=<id> &lang=<code> */
import { StrictMode, useCallback, useEffect, useMemo, useReducer, useState } from "react";
import { createRoot } from "react-dom/client";
import { ACHIEVEMENTS } from "../../shared/achievements-catalog";
import { levelFor, type AchievementSnapshot } from "../../shared/achievements";
import { AchievementsScreen, type AchievementsScreenCategory } from "../components/achievements/AchievementsScreen";
import { MyProfileHost } from "../components/my-profile/MyProfileHost";
import { profilePageEnabled } from "../lib/feature-flags";
import { SettingsModal } from "../components/SettingsModal";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, StoreProvider, useStore, type Action, type AppState } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
document.documentElement.lang = params.get("lang") ?? "en";
await loadLocale(document.documentElement.lang);

const profileGallery = params.get("profile") === "1";
const profileRecent = ["common-thread", "second-opinion", "red-pen"];
const unlocked = new Set(ACHIEVEMENTS.filter((item) => !item.hidden).slice(0, 40).map((item) => item.id));
if (profileGallery) {
  for (const id of profileRecent) unlocked.add(id);
  unlocked.delete("command-collector");
}
const points = ACHIEVEMENTS.filter((item) => unlocked.has(item.id)).reduce((sum, item) => sum + item.points, 0);
const snapshot: AchievementSnapshot = {
  points,
  maxPoints: ACHIEVEMENTS.reduce((sum, item) => sum + item.points, 0),
  level: levelFor(points),
  unlockedCount: unlocked.size,
  count: ACHIEVEMENTS.length,
  streak: 6,
  rewards: [],
  recent: profileGallery ? profileRecent : [...unlocked].slice(-4),
  // a few locked ones with progress (3 of 5), a share of people on some
  items: ACHIEVEMENTS.map((item, index) => {
    const done = unlocked.has(item.id);
    const partial = !done && !item.hidden && (index % 4 === 0 || (profileGallery && item.id === "command-collector"));
    return { id: item.id, current: done ? 1 : partial ? 3 : 0, target: partial ? 5 : 1, ...(index % 3 === 0 ? { percent: 12 + ((index * 7) % 80) } : {}), ...(done ? { unlockedAt: Date.UTC(2026, 9, 20) } : {}) };
  }),
  settings: { showPoints: true, showTitle: true, toasts: true, native: false, public: profileGallery, ...(profileGallery ? { title: "rookie" } : {}) },
};

const original = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
  if (url.endsWith("/api/me/achievements")) {
    if (params.get("state") === "unavailable") return new Response(null, { status: 404 });
    return new Response(JSON.stringify(snapshot), { headers: { "content-type": "application/json" } });
  }
  if (profileGallery && url.endsWith("/api/me/achievements/settings") && init?.method === "PUT") {
    const { settings } = JSON.parse(String(init.body));
    snapshot.settings = { ...snapshot.settings, ...settings };
    return Response.json({ settings: snapshot.settings });
  }
  if (url.includes("/api/me/achievements/")) return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json" } });
  if (url.includes("/api/routines")) return new Response(JSON.stringify({ routines: [], runs: [] }), { headers: { "content-type": "application/json" } });
  return original(input, init);
};

function OpenSettings() {
  const { dispatch } = useStore();
  useEffect(() => { dispatch({ type: "toggleAppSettings", open: true, section: "appearance" }); }, [dispatch]);
  return null;
}

const view = params.get("view") ?? "achievements";
const category = (params.get("category") ?? "all") as AchievementsScreenCategory;

/** The page opens from a button, as from the account menu: a click (or
 * Enter) moves focus first, so the page's own focus handling is what shows. */
function Gallery() {
  const [open, setOpen] = useState(false);
  if (!open) {
    return <button type="button" data-gallery-open="" onClick={() => setOpen(true)} className="m-6 rounded-lg border border-border px-3 py-2 text-[13px]">Open</button>;
  }
  return view === "settings" ? <><OpenSettings /><SettingsModal /></> : <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col"><AchievementsScreen initialCategory={category} /></div>;
}

const profileConfig = {
  features: { skillAuthoring: true, profilePage: true },
  profile: { name: "Sam Rivera" },
} as AppState["config"];
const profileStart = reducer({ ...initialState, connected: true, hydrated: true, config: profileConfig }, {
  type: "showAchievements",
  category,
  achievementId: params.get("achievement") ?? undefined,
});
const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

function ProfileGallery() {
  const [state, apply] = useReducer(reducer, profileStart);
  const dispatch = useCallback((action: Action) => apply(action), []);
  const value = useMemo(() => ({ state, dispatch, ...commands }), [state, dispatch]);
  return (
    <BotEditorStore value={value}>
      <div className="app-content-frame relative flex h-screen min-w-0 bg-app text-ink">
        {profilePageEnabled(state.config) && <MyProfileHost organization={false} onRoutinesBack={() => dispatch({ type: "showChat" })} onOpenRoom={() => {}} />}
      </div>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {profileGallery ? <ProfileGallery /> : (
      <StoreProvider>
        <div className="flex h-screen bg-app text-ink" data-gallery-achievements="">
          <Gallery />
        </div>
      </StoreProvider>
    )}
  </StrictMode>,
);
