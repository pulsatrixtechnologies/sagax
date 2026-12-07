// Browse Bots in the real profile host (?profile) or the catalog window an install link opens, with isolated demo data.
import { useMemo, useReducer, useRef } from "react";
import { createRoot } from "react-dom/client";
import { BotCatalogModal, BotCatalogPane } from "../components/bot-catalog/BotCatalogModal";
import { MyProfileHost } from "../components/my-profile/MyProfileHost";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type AppState, type Bot } from "../state/store";
import type { BotCatalogEntry, BotCatalogResponse } from "../../shared/bot-catalog";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skin = params.get("skin") as SkinId | null;
applySkin(skin && SKIN_IDS.includes(skin) ? skin : readSkin());
const lang = params.get("lang") ?? "en";
await loadLocale(lang);
document.documentElement.lang = lang;
const fr = lang === "fr";
const inProfile = params.has("profile");
const organization = !params.has("solo");
const inConnectApps = params.has("connect-apps");
const canCreate = !params.has("readonly");
const usage = [
  ["nimbus", "Nimbus", fr ? "Classe les demandes et prépare les réponses." : "Sorts incoming requests and drafts replies.", "organization", "blue"],
  ["atlas", "Atlas", fr ? "Prépare une courte synthèse de recherche." : "Prepares a short research brief.", "mine", "orange"],
  ["cedar", "Cedar", fr ? "Trouve les réponses dans les notes de l'équipe." : "Finds answers in the team's notes.", "shared", "green"],
  ["mira", "Mira", fr ? "Vérifie la liste avant la publication." : "Checks the list before publication.", "mine", "pink"],
  ["orbit", "Orbit", fr ? "Trie les travaux terminés." : "Sorts completed work.", "mine", "grey"],
] as const;
const entries: BotCatalogEntry[] = params.has("empty") ? [] : usage
  .filter(([, , , source]) => organization || source === "mine")
  .map(([id, name, description, source, color]) => ({
    id, name, title: "", description, source, look: { color }, primary: false, archived: id === "orbit",
    owner: source === "mine" ? { principalId: "ada", name: "Ada" } : { principalId: "robin", name: "Robin" },
    ...(organization && (id === "nimbus" || id === "atlas") ? { catalog: { published: true, featured: true, category: "operations" } } : {}),
  }));
const response: BotCatalogResponse = { organization, entries, viewer: { principalId: "ada", admin: canCreate, canCreate } };
const bots = entries.filter((entry) => entry.source !== "organization").map((entry): Bot => ({
  id: entry.id, threadId: entry.id, name: entry.name, title: entry.title, description: entry.description,
  color: entry.look.color, messages: [], notifications: true, unread: false,
  modelSelection: { instanceId: "demo-engine", model: "demo-model" },
}));
const start: AppState = {
  ...initialState, connected: true, hydrated: true, bots,
  config: { ...initialState.config, profile: { name: "Ada", email: "ada@example.com" }, features: { skillAuthoring: true, templates: true } } as AppState["config"],
};

const json = (value: unknown, status = 200) => Response.json(value, { status });
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const href = input instanceof Request ? input.url : String(input);
  const { pathname } = new URL(href, location.href);
  if (pathname === "/api/bot-catalog") {
    if (params.has("loading")) return new Promise(() => {});
    return params.has("error") ? json({}, 503) : json(response);
  }
  if (pathname.startsWith("/api/bot-catalog/")) {
    const entry = entries.find((candidate) => pathname.split("/")[3] === candidate.id);
    if (entry && init?.method === "PUT") {
      const patch = JSON.parse(String(init.body));
      entry.catalog = patch.published ? { ...entry.catalog, ...patch } : undefined;
      return json({ catalog: entry.catalog ?? null });
    }
    if (entry && init?.method === "POST") return json({});
    return json({ entry, soul: entry?.description, memories: null, skills: [], routines: [], integrations: [] });
  }
  if (pathname === "/api/bot-presets") return json({ presets: [] });
  if (pathname === "/api/team-library/xai") return json({ url: "https://x.ai/bot/marketplace", bots: [] });
  if (pathname === "/api/team-library/catalog") return json({
    repositoryUrl: "https://example.com/templates",
    teams: inProfile ? [{
      slug: "calendar-brief", name: fr ? "Résumé du calendrier" : "Calendar brief",
      summary: fr ? "Prépare les notes des prochaines rencontres." : "Prepares notes for upcoming meetings.",
      category: "Operations", members: 1, skills: [], requires: { apps: ["Calendar"] },
    }] : [],
  });
  if (pathname === "/api/bots/import/upload") return json({
    id: "demo-import", preview: {
      kind: "zip", name: "Lumen", importName: "Lumen", includes: {},
      hasConversations: false, hasSharing: false, created: [], skipped: [], needsAction: [],
    },
  });
  if (pathname === "/api/bots/import/demo-import") return json({ name: "Lumen", botId: "lumen" });
  if (pathname.startsWith("/api/")) return json({});
  return realFetch(input, init);
};

const opened = inConnectApps
  ? reducer(start, { type: "togglePlugins", open: true })
  : inProfile ? reducer(start, { type: "showProfile", view: "browse-bots" }) : reducer(start, { type: "openBotCatalog" });
const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

function Gallery() {
  const [state, dispatch] = useReducer(reducer, opened);
  const back = useRef<(() => boolean) | null>(null);
  const store = useMemo(() => ({ state, dispatch, ...commands }), [state]);
  return (
    <BotEditorStore value={store as never}>
      <div className="app-content-frame relative flex h-dvh min-w-0 bg-app text-ink" data-gallery-view={state.activeView ?? "chat"}>
        {state.activeView === "browse-bots" || state.activeView === "profile"
          ? <MyProfileHost organization={organization} onRoutinesBack={() => dispatch({ type: "showChat" })} onOpenRoom={() => {}} />
          : null}
        {inConnectApps && state.pluginsOpen && <BotCatalogPane tabLabel="Bots" onClose={() => dispatch({ type: "togglePlugins", open: false })} backRef={back} />}
        {state.botCatalogOpen && <BotCatalogModal />}
      </div>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<Gallery />);
