import {
  Presentation, PenTool, Network, Repeat, Bell, CalendarDays, ChevronDown, Compass, Ellipsis, FileText, Folder,
  Library, MessageSquare, Mic, PanelLeft, Plus, Search, SlidersHorizontal,
  SquarePen, UserCircle, type LucideIcon,
} from "lucide-react";
import { ComposerSendButton } from "../components/ComposerControls";
import { Composer } from "../components/Composer";
import { KeyboardShortcutsModal } from "../components/KeyboardShortcutsModal";
import { SidebarPlaces } from "../components/SidebarPlaces";
import { RecentThreads } from "../components/RecentThreads";
import { SettingRow, Switch } from "../components/SettingsPrimitives";
import { useMemo, useReducer } from "react";
import { createRoot } from "react-dom/client";

import { AppSidebar } from "../components/AppSidebar";
import { ChatView } from "../components/ChatView";
import { LayoutFrame } from "../App.tsx-parts/LayoutFrame";
import { UiCustomizeContextMenu, UiCustomizeProvider } from "../components/ui-customize";
import { loadLocale } from "../lib/i18n";
import { applyInterfacePreset } from "../lib/interface-presets";
import { applySkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { SIDEBAR_DEFAULT_WIDTH } from "../lib/sidebar-preferences";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type Message } from "../state/store";
import "../styles.css";

const PROPOSALS = ["current", "a", "b", "c"] as const;
type Proposal = (typeof PROPOSALS)[number];

const params = new URLSearchParams(location.search);
const proposalParam = params.get("proposal") ?? "current";
const proposal: Proposal = (PROPOSALS as readonly string[]).includes(proposalParam) ? proposalParam as Proposal : "current";
const lang = params.get("lang") === "fr" ? "fr" : "en";
const skinParam = params.get("skin") as SkinId | null;
const skin: SkinId = skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) && String(skinParam).startsWith("claude-")
  ? skinParam
  : "claude-light";
await loadLocale(lang);
applyInterfacePreset("claude");
applySkin(skin);

const at = Date.UTC(2026, 10, 1, 13, 0);
document.cookie = `sagax-gallery-lang=${lang}; path=/; SameSite=Lax`;
const realFetch = window.fetch.bind(window);
const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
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

const line = (id: string, role: Message["role"], text: string, minute: number, parentId?: string): Message =>
  ({ id, role, kind: "text", text, at: at + minute * 60_000, parentId }) as Message;

const thread: Message[] = [
  line("u0", "user", "What should I look at first today?", 0),
  line("b0", "bot", "Three items are waiting. The billing note is the one that needs a decision.", 1, "u0"),
  line("u1", "user", "Leave the meeting note for this afternoon.", 2, "b0"),
  line("b1", "bot", "Done. I will bring it back after lunch, and the billing note stays at the top.", 3, "u1"),
];

const bot = (id: string, name: string, title: string, extra: Partial<Bot>, last: string, minute: number): Bot => ({
  id,
  threadId: `t-${id}`,
  name,
  title,
  description: "",
  notifications: true,
  color: "green",
  unread: false,
  modelSelection: { instanceId: "gallery", model: "m" },
  messages: [line(`m-${id}`, "bot", last, minute)],
  tasks: [{ threadId: `t-${id}`, title, createdAt: at, updatedAt: at + minute * 60_000 }],
  ...extra,
} as Bot);

const team: Bot[] = [
  { ...bot("main", "Main", "Daily priorities", { chiefOfStaff: true, mascotBody: "squircle", pinned: true, color: "green" }, "", 1),
    messages: thread, activeLeafId: thread.at(-1)?.id } as Bot,
  bot("billing", "Billing", "Invoice review", { color: "pink", mascotBody: "circle", section: "My team" }, "The note is ready for a decision.", 20),
  bot("meeting", "Meeting", "Meeting outline", { color: "orange", mascotBody: "drop", section: "My team" }, "Held until this afternoon.", 40),
  bot("notes", "Notes", "Research notes", { color: "teal", mascotBody: "blob", section: "My team" }, "Nothing new since yesterday.", 80),
];

const start: AppState = {
  ...initialState,
  connected: true,
  hydrated: true,
  selectedId: "main",
  config: { profile: { name: "QA" } } as AppState["config"],
  bots: team,
  sections: ["My team"],
  instances: [{ instanceId: "gallery", driverKind: "codex", displayName: "Gallery", snapshot: { state: "available" }, models: { options: [{ id: "m", label: "Gallery model" }] } } as unknown as AppState["instances"][number]],
} as AppState;

function galleryReducer(state: AppState, action: Action): AppState {
  try {
    return reducer(state, action);
  } catch {
    return state;
  }
}

const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

const screen = params.get("screen") ?? "sidebar";
const noop = () => {};

function Rows({ items }: { items: [LucideIcon, string][] }) {
  return <SidebarPlaces divider={false} places={items.map(([icon, label]) => ({
    key: label, label, icon, active: label === "Daily priorities", onSelect: noop,
  }))} />;
}

function Column() {
  const minimal = proposal === "c";
  return (
    <aside style={{ width: SIDEBAR_DEFAULT_WIDTH }} className="flex h-full flex-col gap-1 border-r border-sidebar-pane-edge bg-sidebar p-2 text-sidebar-ink">
      <div className="flex h-10 items-center justify-between px-3"><PanelLeft size={18} />
        {proposal === "b" && <span className="flex items-center gap-3 text-sm">Chat / Code <Bell size={16} /></span>}
      </div>
      <Rows items={minimal ? [[SquarePen, "New"], [FileText, "Pages"]] : [[SquarePen, "Start conversation"], [Plus, "Create…"]]} />
      {proposal === "a" && <div className="ml-5 border-l border-sidebar-hairline pl-2">
        <Rows items={[[Folder, "Project"], [FileText, "Document"], [Presentation, "Slide deck"], [PenTool, "Design"]]} />
      </div>}
      <h3 className="px-3 pt-3 text-xs text-ink-secondary">Pinned</h3>
      <Rows items={minimal ? [[MessageSquare, "Daily priorities"]] : [[MessageSquare, "Daily priorities"], [CalendarDays, "Calendar"]]} />
      {minimal ? <RecentThreads /> : <>
        <h3 className="flex items-center justify-between px-3 pt-3 text-xs text-ink-secondary">Spring launch <Ellipsis size={15} /></h3>
        <Rows items={[[FileText, "Product brief"], [Folder, "Release assets"]]} />
        <h3 className="flex items-center justify-between px-3 pt-3 text-xs text-ink-secondary">Latest conversations <SlidersHorizontal size={14} /></h3>
        <Rows items={[[MessageSquare, "Research notes"], [MessageSquare, "Meeting outline"], [MessageSquare, "Invoice review"]]} />
        <span className="flex items-center gap-2 px-3 py-1 text-sm text-ink-secondary"><ChevronDown size={16} />More conversations</span>
      </>}
      <div className="mt-auto border-t border-sidebar-hairline pt-2">
        <Rows items={minimal ? [[Folder, "Projects"], [Library, "Library"], [Compass, "Capabilities"]] :
          [[Folder, "Projects"], [Library, "Library"], [Compass, "Explore"]]} />
        {proposal === "b" && <>
          <Rows items={[[Ellipsis, "Sagax tools"]]} />
          <div className="ml-5 border-l border-sidebar-hairline pl-2">
            <Rows items={[[Network, "Team map"], [FileText, "My apps"], [Repeat, "Routines"], [Plus, "Capabilities"]]} />
          </div>
        </>}
        <Rows items={[[Search, "Search"], [UserCircle, "QA"]]} />
      </div>
    </aside>
  );
}

function Workspace() {
  return (
    <div className="app-shell-row relative flex h-dvh" data-layout-left="places">
      {proposal === "current" || screen === "settings"
        ? <AppSidebar drawerOpen={false} onDrawerOpenChange={noop} composeOpen={false} onCompose={noop} />
        : <Column />}
      <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col">
        {screen === "settings" && proposal !== "current" ? <Preferences /> :
          <LayoutFrame botId="main" botListOpen={false} onOpenBotList={noop}>
            <ChatView bot={team[0]} />
          </LayoutFrame>}
      </div>
      {screen === "settings" && proposal === "current" && <KeyboardShortcutsModal open onClose={noop} />}
    </div>
  );
}

const bindings = [
  ["Open a conversation", "Option twice"],
  ["Speak a chat message", "Caps Lock"],
  ["Dictate at the cursor", "Right Command"],
  ["Speak a writing request", "Right ⌘ + Right ⌥"],
  ["Type a writing request", "Right Option"],
];

function Preferences() {
  const compact = proposal === "c";
  return (
    <main className="mx-auto w-[720px] pt-16">
      <p className="mb-2 text-sm text-ink-secondary">Settings / Desktop</p>
      <h1 className="mb-8 text-2xl font-semibold">Keyboard shortcuts</h1>
      {bindings.map(([title, key], index) => <div key={key}>
        {!compact && (index === 0 || index === 2) &&
          <h2 className="mt-6 mb-2 text-sm font-semibold">{index ? "Write in other apps" : "Quick entry"}</h2>}
        {!compact && index === 2 && <SettingRow title="Enable writing across apps">
          <Switch checked aria-label="Enable writing across apps" />
        </SettingRow>}
        <SettingRow title={title} subtitle={compact ? key : undefined}>
          <div className="flex items-center gap-4 text-sm">
            {!compact && <>{key}<ChevronDown size={15} /></>}
            <Switch checked={index !== 1} aria-label={title} />
          </div>
        </SettingRow>
      </div>)}
      {!compact && <>
        <SettingRow title="Polish dictated text"><Switch checked={false} aria-label="Polish" /></SettingRow>
        <SettingRow title="Excluded apps"><span>Manage</span></SettingRow>
      </>}
      {proposal === "b" && <SettingRow title="Dictate in the Sagax window"><kbd>Command + D</kbd></SettingRow>}
    </main>
  );
}

const panel = "rounded-2xl border border-composer-ring bg-raised p-5 shadow-xl";
const action = "rounded-full bg-ink px-4 py-2 text-app";

function Entry() {
  return (
    <section data-page-stage-chat="" className={panel + " absolute top-[40%] left-1/2 w-[680px] -translate-x-1/2"}>
      {proposal !== "c" && <div className="mb-4 flex items-center gap-2 text-sm font-medium">
        New conversation <ChevronDown size={16} />
        <span className="ml-auto flex items-center gap-2 text-ink-secondary"><Mic size={15} />Caps Lock</span>
      </div>}
      {proposal === "a" ? <div className="flex items-center justify-between">
        <input readOnly className="flex-1 bg-transparent text-lg" value="When should we reserve the next print run?" />
        <ComposerSendButton label="Send" title="Send" disabled={false} queued={false} onClick={noop} />
      </div> : <Composer bot={team[0]} focusOnOpen={false} />}
      {proposal !== "c" && <p className="mt-4 border-t border-hairline pt-3 text-sm text-ink-secondary">
        Drag over an area or choose a window to attach it.
      </p>}
    </section>
  );
}

function Write() {
  if (proposal === "c") return <div className="mt-6 rounded-xl border border-hairline p-4">
    <SettingRow title="Draft ready" subtitle="Please confirm the print run by Friday.">
      <button className={action}>Copy</button>
    </SettingRow>
  </div>;
  return (
    <section className={panel + " mt-5 w-[600px]"}>
      <SettingRow title="Draft for this document" subtitle="Right Option">
        <span className="text-xs text-ink-secondary">Esc to dismiss</span>
      </SettingRow>
      <p className="my-4 leading-7">Please confirm the print run by Friday so we can reserve a production slot before the spring launch.</p>
      <div className="flex items-center justify-end gap-5 text-sm">
        {proposal === "b" && <button className="mr-auto">Continue in Sagax</button>}
        <button>Copy</button><button className={action}>Insert at cursor</button>
      </div>
    </section>
  );
}

function Editor() {
  return (
    <main className="relative h-dvh bg-panel pt-12">
      <article className="mx-auto h-[800px] w-[940px] rounded-xl border border-hairline bg-app shadow-sm">
        <header className="flex items-center gap-3 border-b border-hairline p-5 text-sm text-ink-secondary">
          <FileText size={18} /> Documents / Spring launch <span className="ml-auto">Saved</span>
        </header>
        <div className="mx-auto w-[680px] pt-20">
          <h1 className="mb-5 text-3xl font-semibold">Production notes</h1>
          <p className="mb-6 text-lg leading-8">The final proofs are ready. We have enough paper for the first run and a second batch of samples.</p>
          <div className="h-6 border-l-2 border-ink" />
          {screen === "write" && proposal !== "current" && <Write />}
        </div>
      </article>
      {screen === "entry" && proposal !== "current" && <Entry />}
    </main>
  );
}

function Stage() {
  return <div data-claude-desktop-ready={screen} className="h-dvh bg-app text-ink">
    {screen === "sidebar" || screen === "settings" ? <Workspace /> : <Editor />}
  </div>;
}

function Gallery() {
  const [state, apply] = useReducer(galleryReducer, start);
  const dispatch = useMemo(() => (action: Action) => apply(action), []);
  const value = useMemo(() => ({ state, dispatch, ...commands }), [state, dispatch]);
  return (
    <BotEditorStore value={value as never}>
      <Stage />
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(
  <UiCustomizeProvider>
    <UiCustomizeContextMenu />
    <Gallery />
  </UiCustomizeProvider>,
);
