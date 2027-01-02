/** Projects (M-20261216-012, #8195) on the real shell pieces, for headless
 * captures (scripts/capture/projects-place-and-pages.mjs): the real
 * AppSidebar beside the main column, which shows the Projects page, a
 * project's page or a project's conversation (ChatView), on a synthetic
 * store. It answers /api itself; nothing reaches a server. Every name is
 * made up (Ada, Atlas, Nimbus).
 * ?skin=<id>&lang=en|fr&projects=on|off&view=chat|projects|project|conversation
 * &dialog=new: the New project window over the page.
 * &layout=<id>&width=<px>&density=<id>: the left column's layout, width and
 * density; &roster=1 puts Iris and Lina in a team, so the Projects section
 * stands beside another section and its bot rows.
 * &preset=grok: the Grok Bot layout; &state=empty: a new project (list: none);
 * &customize=1: the Customize mode. */
import { StrictMode, useCallback, useEffect, useMemo, useReducer, useState } from "react";
import { createRoot } from "react-dom/client";

import { AppSidebar } from "../components/AppSidebar";
import { ChatView } from "../components/ChatView";
import { ConfirmProvider } from "../components/ConfirmProvider";
import { UiCustomizeContextMenu } from "../components/ui-customize";
import { NewProjectDialog } from "../components/projects/NewProjectDialog";
import { ProjectsView } from "../components/projects/ProjectsPage";
import { UiCustomizeChrome } from "../components/ui-customize/UiCustomizeChrome";
import { UiCustomizeProvider, useUiCustomize } from "../components/ui-customize/UiCustomizeMode";
import { loadLocale } from "../lib/i18n";
import { SIDEBAR_DENSITY_KEY } from "../lib/sidebar-preferences";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type InstanceInfo, type Message } from "../state/store";
import { useStoreSelector } from "../state/store-selector";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
const lang = params.get("lang") ?? "en";
await loadLocale(lang);
const fr = lang === "fr";
const view = params.get("view") ?? "chat";
const empty = params.get("state") === "empty";
try {
  localStorage.setItem("sagax.interfaceMode.v1", "advanced");
  localStorage.setItem("omb-sidebar-width-v2", params.get("width") ?? "300");
  localStorage.setItem("sagax.interfaceLayout.v1", params.get("layout") ?? params.get("preset") ?? "sagax");
  if (params.get("density")) localStorage.setItem(SIDEBAR_DENSITY_KEY, params.get("density")!);
  localStorage.setItem("omb-show-threads", "0");
  localStorage.setItem("sagax.projects.v1", params.get("projects") === "off" ? "off" : "on");
} catch {
  // the defaults still render
}

const now = Date.now();
const hours = (n: number) => now - n * 3_600_000;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let instructions = fr
  ? "# Instructions du projet Nimbus\n\n- Réponds en français du Québec.\n- Ne publie jamais sans ma demande.\n- Garde les maquettes dans /design."
  : "# Nimbus project instructions\n\n- Answer in Quebec French.\n- Never publish without my ask.\n- Keep mockups in /design.";
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (url.pathname === "/api/config") return reply({ profile: { name: "Ada" } });
  // the person's computers: this one is Ada's Mac
  if (url.pathname === "/api/me/desktop-bridge") {
    return reply({
      connected: true, tunnel: false, workplace: "auto", activity: [], order: null,
      desktops: [{ id: "d-mac", name: "Ada's Mac", platform: "darwin", online: true, busy: false, lastSeenAt: now, capabilities: { localVm: false }, access: "always" }],
      devices: [
        { key: "ada-mac", name: fr ? "Mac de Ada" : "Ada's Mac", kind: "computer", platform: "darwin", online: true, lastSeenAt: now, access: "always", current: true, desktopId: "d-mac" },
        { key: "ada-pc", name: fr ? "PC du bureau" : "Office PC", kind: "computer", platform: "win32", online: false, lastSeenAt: hours(30), access: "always", current: false, desktopId: null },
      ],
    });
  }
  if (url.pathname === "/api/bots/atlas/projects/p-nimbus/instructions" && init?.method === "PUT") {
    instructions = (JSON.parse(String(init.body)) as { text: string }).text;
    return reply({ instructions: { text: instructions, bytes: new TextEncoder().encode(instructions).length, lines: 5, maxBytes: 12_000, maxLines: 100, over: false } });
  }
  if (url.pathname === "/api/bots/atlas/projects/p-nimbus/content") {
    return reply({
      instructions: { text: instructions, bytes: new TextEncoder().encode(instructions).length, lines: 5, maxBytes: 12_000, maxLines: 100, over: false },
      files: [
        { name: "brief-client.pdf", path: "projects/p-nimbus/files/brief-client.pdf", bytes: 217_088, modifiedAt: hours(30) },
        { name: "logo.svg", path: "projects/p-nimbus/files/logo.svg", bytes: 8_192, modifiedAt: hours(50) },
        { name: "meeting-notes.md", path: "projects/p-nimbus/files/meeting-notes.md", bytes: 3_072, modifiedAt: hours(4) },
      ],
      fileMaxBytes: 100 * 1024 * 1024,
    });
  }
  if (url.pathname === "/api/bots/atlas/projects/p-new/content") {
    return reply({ instructions: { text: "", bytes: 0, lines: 0, maxBytes: 12_000, maxLines: 100, over: false }, files: [], fileMaxBytes: 100 * 1024 * 1024 });
  }
  if (url.pathname === "/api/threads/t-mockups/files") {
    return reply({ files: [{ id: "f-home", messageId: "m1", source: "written", path: "home.png", name: fr ? "accueil.png" : "home-page.png", at: hours(26), size: 40_960, available: true }] });
  }
  if (/^\/api\/threads\/[^/]+\/files$/.test(url.pathname)) return reply({ files: [] });
  if (url.pathname === "/api/pages") return reply({ pages: [], catalog: true });
  if (url.pathname === "/api/artifacts") {
    return reply({ artifacts: [{ id: "a-board", botId: "atlas", threadId: "t-quarterly", title: fr ? "Tableau du trimestre" : "Quarter board", favorite: false, popped: false, createdAt: hours(3), updatedAt: hours(2), rev: 1, refresh: { state: "idle", failures: 0 } }] });
  }
  if (url.pathname.startsWith("/api/")) return reply({});
  return realFetch(input, init);
};
class SilentEventSource {
  onmessage = null;
  onerror = null;
  onopen = null;
  readyState = 0;
  constructor(readonly url: string) {}
  addEventListener() {}
  removeEventListener() {}
  close() {}
}
(window as unknown as { EventSource: unknown }).EventSource = SilentEventSource;

const line = (id: string, role: Message["role"], text: string, at: number): Message => ({ id, role, kind: "text", text, at }) as Message;
const projects = empty ? (view === "projects" ? [] : [{ id: "p-new", name: "Nimbus", project: { place: { where: "auto" }, updatedAt: hours(0) } }]) : [
  { id: "p-nimbus", name: "Nimbus", emoji: "🌀", project: { description: fr ? "Le site du client Nimbus : maquettes, contenu et sauvegardes." : "The Nimbus client site: mockups, copy and backups.", place: { where: "this_computer", device: "ada-mac", folder: "~/projets/nimbus" }, instructions: { bytes: 160, updatedAt: hours(30) }, files: 3, updatedAt: hours(30) } },
  { id: "p-atlas", name: fr ? "Rapports" : "Reports", emoji: "🗺️", project: { description: fr ? "Les rapports hebdomadaires de l'équipe." : "The team's weekly reports.", place: { where: "cloud" }, updatedAt: hours(5) } },
  { id: "p-office", name: fr ? "Inventaire" : "Inventory", emoji: "📦", project: { description: fr ? "Le parc du bureau." : "The office's machines.", place: { where: "this_computer", device: "ada-pc", folder: "C:\\Inventaire" }, updatedAt: hours(70) } },
  { id: "p-example", name: fr ? "Idées" : "Ideas", emoji: "💡", project: { place: { where: "auto" }, updatedAt: hours(90) } },
  { id: "f-reading", name: fr ? "Lectures" : "Reading" },
];
let folders: Array<{ id: string; name: string; project?: object }> = projects;
const conversation = view === "conversation";
const atlas: Bot = {
  id: "atlas", threadId: conversation ? "t-quarterly" : "t-atlas", name: "Atlas", title: fr ? "Projets web" : "Web projects", description: "", notifications: true, color: "blue", unread: false,
  modelSelection: { instanceId: "gallery", model: "m" },
  messages: conversation
    ? [line("q1", "user", fr ? "Où en est-on avec le rapport trimestriel ?" : "Where are we on the quarterly report?", hours(2)), line("q2", "bot", fr ? "Les chiffres sont prêts, il manque les notes de la réunion." : "The numbers are ready, the meeting notes are missing.", hours(2) + 60_000)]
    : [line("a1", "bot", fr ? "Bonjour Ada, je suis là." : "Hi Ada, I'm here.", hours(1))],
  projects,
  tasks: [
    { threadId: "t-atlas", title: fr ? "Général" : "General", createdAt: hours(200), updatedAt: hours(1) },
    { threadId: "t-quarterly", title: fr ? "Rapport trimestriel" : "Quarterly report", createdAt: hours(3), updatedAt: hours(2), projectId: "p-nimbus", inProject: true },
    { threadId: "t-mockups", title: fr ? "Maquettes de la page d'accueil" : "Home page mockups", createdAt: hours(30), updatedAt: hours(26), projectId: "p-nimbus", inProject: true },
    { threadId: "t-backup", title: fr ? "Sauvegarde hebdomadaire" : "Weekly backup", createdAt: hours(80), updatedAt: hours(72), projectId: "p-nimbus", inProject: true },
    { threadId: "t-reports", title: fr ? "Rapport de la semaine" : "This week's report", createdAt: hours(6), updatedAt: hours(5), projectId: "p-atlas", inProject: true },
  ],
} as unknown as Bot;
const nova = { id: "nova", threadId: "t-nova", name: "Nova", title: "", description: "", notifications: true, color: "green", unread: false, pinned: true, chiefOfStaff: true,
  modelSelection: { instanceId: "gallery", model: "m" }, messages: [line("n1", "bot", fr ? "Je coordonne la semaine." : "I'm coordinating the week.", hours(3))],
  tasks: [{ threadId: "t-nova", title: fr ? "Général" : "General", createdAt: hours(100), updatedAt: hours(3) }] } as unknown as Bot;
const teammate = (id: string, name: string, title: string, color: string, text: string, at: number) => ({ id, threadId: `t-${id}`, name, title, description: "", notifications: true, color, unread: false, section: "Studio",
  modelSelection: { instanceId: "gallery", model: "m" }, messages: [line(`m-${id}`, "bot", text, at)],
  tasks: [{ threadId: `t-${id}`, title: fr ? "Général" : "General", createdAt: at, updatedAt: at }] }) as unknown as Bot;
const roster = params.get("roster") !== "1" ? [] : [
  teammate("iris", "Iris", fr ? "Recherche" : "Research", "orange", fr ? "J'ai trois sources à te montrer." : "I have three sources to show you.", hours(4)),
  teammate("lina", "Lina", "Design", "pink", fr ? "La grille est prête." : "The grid is ready.", hours(6)),
];

const start: AppState = {
  ...initialState,
  connected: true,
  hydrated: true,
  selectedId: "atlas",
  config: { profile: { name: "Ada" } } as AppState["config"],
  bots: [nova, atlas, ...roster],
  sections: roster.length ? ["Studio"] : [],
  activeView: view === "projects" || view === "project" ? "projects" : "chat",
  projectsFocus: view === "project" ? { botId: "atlas", projectId: empty ? "p-new" : "p-nimbus" } : null,
  instances: [{ instanceId: "gallery", driverKind: "codex", displayName: "Gallery", snapshot: { state: "available" }, models: { options: [{ id: "m", label: "Gallery model" }] } } as unknown as InstanceInfo],
} as AppState;

function galleryReducer(state: AppState, action: Action): AppState {
  try {
    return reducer(state, action);
  } catch {
    return state;
  }
}
const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

function Main() {
  const projectsShown = useStoreSelector((state) => state.activeView === "projects");
  const selected = useStoreSelector((state) => state.bots.find((entry) => entry.id === state.selectedId) ?? state.bots[0]!);
  const [dialog, setDialog] = useState(params.get("dialog") === "new");
  return (
    <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col" data-sidebar-follower="">
      {projectsShown ? <ProjectsView /> : <ChatView bot={selected} />}
      {dialog && <NewProjectDialog botId="atlas" onClose={() => setDialog(false)} />}
    </div>
  );
}

/** The Customize mode, opened by the address (its own gesture is a right click). */
function Customize() {
  const { active, begin } = useUiCustomize();
  useEffect(() => { if (params.get("customize") === "1") begin(null); }, []);
  return active ? <UiCustomizeChrome /> : null;
}

function Gallery() {
  const [state, apply] = useReducer(galleryReducer, start);
  const dispatch = useCallback((action: Action) => {
    // Edit and Delete answer as the server does: the bot, then the caller's own step
    if (action.type === "updateProject" || action.type === "deleteProject") {
      const { type, projectId } = action;
      setTimeout(() => {
        folders = type === "deleteProject" ? folders.filter((folder) => folder.id !== projectId)
          : folders.map((folder) => folder.id === projectId ? { ...folder, name: action.patch.name ?? folder.name, project: { ...folder.project, ...action.patch.project } } : folder);
        apply({ type: "botPatched", bot: { ...atlas, projects: folders } } as unknown as Action);
        if (type === "deleteProject") action.onDeleted?.();
        else action.onSaved?.();
      }, 0);
      return;
    }
    apply(action);
  }, []);
  const value = useMemo(() => ({ state, dispatch, ...commands }), [state, dispatch]);
  return (
    <BotEditorStore value={value as never}>
      <ConfirmProvider>
        <UiCustomizeProvider>
          <div className="flex h-dvh flex-col" data-app-shell="" data-projects-gallery={view}>
            <div className="app-shell-row relative flex min-h-0 flex-1">
              <AppSidebar drawerOpen={false} onDrawerOpenChange={() => {}} composeOpen={false} onCompose={() => {}} />
              <Main />
            </div>
          </div>
          <Customize />
          <UiCustomizeContextMenu />
        </UiCustomizeProvider>
      </ConfirmProvider>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);
