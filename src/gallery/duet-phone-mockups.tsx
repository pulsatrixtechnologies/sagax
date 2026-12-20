import { createPortal } from "react-dom";
import { RoundsHeader } from "../components/RoundsHeader";
import { CIRCLE_LABEL_BUTTON } from "../lib/circle-button";
import {
  Archive, ArrowUp, AudioLines, Bookmark, Bot as BotIcon, Check, ChevronRight,
  CircleHelp, Clock, FileText, Hash, House, ListChecks, MapPin,
  Play, Plus, Presentation, Repeat, Sparkles, Trash2, type LucideIcon,
} from "lucide-react";

import { useEffect, useMemo, useReducer, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

import { AppSidebar } from "../components/AppSidebar";
import { ChatView } from "../components/ChatView";
import { LayoutLibraryView, LayoutTabBar, type LayoutTab } from "../components/LayoutTabBar";
import { TasksView } from "../components/TasksView";
import { LayoutFrame } from "../App.tsx-parts/LayoutFrame";
import { UiCustomizeContextMenu, UiCustomizeProvider } from "../components/ui-customize";
import { cn } from "../lib/cn";
import { loadLocale } from "../lib/i18n";
import { applyInterfacePreset } from "../lib/interface-presets";
import { applySkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type Message } from "../state/store";
import "../styles.css";

import { SIDEBAR_DRAWER_BELOW } from "../lib/sidebar-preferences";

// Model the wider handset without changing the product's viewport policy.
const media = window.matchMedia.bind(window);
window.matchMedia = query => media(query === `(min-width: ${SIDEBAR_DRAWER_BELOW}px)`
  ? "(min-width: 431px)" : query);

const PROPOSALS = ["current", "a", "b", "c"] as const;
type Proposal = (typeof PROPOSALS)[number];
const TABS: readonly LayoutTab[] = ["chat", "tasks", "library"];

const params = new URLSearchParams(location.search);
const proposalParam = params.get("proposal") ?? "current";
const proposal: Proposal = (PROPOSALS as readonly string[]).includes(proposalParam) ? proposalParam as Proposal : "current";
const lang = "en";
const skinParam = params.get("skin") as SkinId | null;
const skin: SkinId = skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) && String(skinParam).startsWith("duet-")
  ? skinParam
  : "duet-light";
await loadLocale(lang);
// The preset the person actually wears: layout, theme, model chip out of the
// bar, thread list hidden. The requested light or dark variant is applied
// after, so a capture can show either one.
applyInterfacePreset("duet");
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
  line("u0", "user", "How is the exhibition guide coming along?", 0),
  line("b0", "bot", "The visitor guide is ready. Which entrance should the tour start at?", 1, "u0"),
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
  tasks: [{ threadId: `t-${id}`, title: "General", createdAt: at, updatedAt: at + minute * 60_000 }],
  ...extra,
} as Bot);

const team: Bot[] = [
  { ...bot("main", "Main", "Main thread", { chiefOfStaff: true, mascotBody: "squircle", pinned: true, color: "green" }, "", 1),
    messages: thread, activeLeafId: thread.at(-1)?.id } as Bot,
  bot("billing", "Funding", "Grants", { color: "pink", mascotBody: "circle", section: "My team" }, "Budget ready.", 20),
  bot("meeting", "Events", "Tours", { color: "orange", mascotBody: "drop", section: "My team" }, "Two visits.", 40),
  bot("notes", "Notes", "Drafts", { color: "teal", mascotBody: "blob", section: "My team" }, "Guide ready.", 80),
];

const start: AppState = {
  ...initialState,
  connected: true,
  hydrated: true,
  selectedId: "main",
  config: { profile: { name: "Account" } } as AppState["config"],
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
const screen = params.get("screen") ?? "topics";
const current = proposal === "current";
const extended = proposal === "b";
const minimal = proposal === "c";
const primary = "inline-flex h-10 items-center gap-2 rounded-full bg-accent px-4 text-sm font-medium text-accent-ink";

function Row({ icon: Icon, title, detail, action, selected }: {
  icon: LucideIcon; title: string; detail?: string; action?: string; selected?: boolean;
}) {
  return (
    <div className={cn("flex items-center gap-3 rounded-2xl px-3 py-3", selected && "bg-card")}>
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-full", selected ? "bg-accent text-accent-ink" : "bg-circle text-ink-secondary")}>
        <Icon size={18} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-medium">{title}</div>
        {detail && <div className="mt-0.5 text-[13px] text-ink-secondary">{detail}</div>}
      </div>
      {action ? <button className={CIRCLE_LABEL_BUTTON}>{action}</button> : <ChevronRight size={16} className="text-ink-secondary" />}
    </div>
  );
}

function Heading({ children, action }: { children: ReactNode; action?: string }) {
  return <div className="mb-4 flex items-center justify-between px-2">
    <h1 className="text-[22px] font-semibold">{children}</h1>
    {action && <button className={primary}><Plus size={16} />{action}</button>}
  </div>;
}

function Section({ children }: { children: ReactNode }) {
  return <h2 className="mb-1 mt-4 px-3 text-[13px] font-medium text-ink-secondary">{children}</h2>;
}

function Topics() {
  return <aside className="absolute inset-y-0 left-0 z-50 w-[84%] overflow-auto bg-app px-3 pt-8 text-ink shadow-xl">
    <Heading action={minimal ? "New thread" : "New topic"}>{minimal ? "Threads" : "Topics"}</Heading>
    <Row icon={House} title="Main conversation" detail="Tour entrance · 9:14" selected />
    <Section>{minimal ? "Other threads" : "Shared memory"}</Section>
    <Row icon={Hash} title="Spring exhibition" detail="Visitor guide ready" />
    <Row icon={Hash} title="School visits" detail="Two dates confirmed" />
    <Row icon={Hash} title="Print budget" detail="Updated estimates" />
    {(extended || minimal) && <>
      <Section>Workspace</Section>
      <Row icon={BotIcon} title="Bots and rooms" />
      {extended && <Row icon={Archive} title="Archived threads" />}
    </>}
  </aside>;
}

function Tasks() {
  if (current) return <TasksView onOpen={() => {}} />;
  if (minimal) return <>
    <div className="px-6">
      <Row icon={Plus} title="Start a task in chat" />
      <Row icon={Bookmark} title="Saved threads" detail="Print labels" />
    </div>
    <TasksView onOpen={() => {}} />
  </>;
  return <main className="flex-1 overflow-auto px-5 pt-2">
    <Heading action="Add task">Tasks</Heading>
    <Row icon={CircleHelp} title="Choose an entrance" detail="Your decision · Tour map" selected action="Reply" />
    <Section>In progress</Section>
    <Row icon={Clock} title="Check image credits" detail="12 of 18 works checked" />
    <Section>Saved for later</Section>
    <Row icon={Bookmark} title="Print labels" action="Start" />
    <Section>Suggested</Section>
    <Row icon={Sparkles} title="Draft a tour invite" action="Accept" />
    <Section>History</Section>
    <Row icon={Check} title="Visitor guide" detail="Completed at 9:10" />
    {extended && <Row icon={Repeat} title="Approvals and routines" />}
  </main>;
}

function Work() {
  if (current) return <LayoutLibraryView />;
  if (minimal) return <>
    <div className="px-6">
      <Section>Completed in this chat</Section>
      <Row icon={FileText} title="Visitor guide" detail="Document · 9:10" action="Open" />
    </div>
    <LayoutLibraryView />
  </>;
  return <main className="flex-1 overflow-auto px-5 pt-2">
    <Heading>Finished work</Heading>
    <section className="rounded-2xl border border-circle-ring bg-card p-4">
      <div className="mb-4 rounded-xl bg-app p-5">
        <div className="flex items-center gap-2 text-[13px] text-ink-secondary"><MapPin size={15} />Spring exhibition</div>
        <h2 className="my-3 font-serif text-2xl">Visitor guide</h2>
        <p className="text-sm leading-6">Start in the glass atrium. Follow the blue tiles to the sculpture garden.</p>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-[13px] text-ink-secondary">4 pages · 9:10</span>
        <button className={primary}>Review and edit</button>
      </div>
    </section>
    <Section>Earlier this week</Section>
    <Row icon={Presentation} title="Opening talk" detail="12 slides · Friday" />
    <Row icon={ListChecks} title="Installation plan" detail="Spreadsheet · Tuesday" />
    {extended && <><Section>Workspace</Section><div className="flex gap-2 px-3">
      <button className={CIRCLE_LABEL_BUTTON}>All files</button>
      <button className={CIRCLE_LABEL_BUTTON}>My apps</button>
    </div></>}
  </main>;
}

function AudioPreview() {
  const [shell, setShell] = useState<Element | null>(null);
  useEffect(() => {
    const composer = document.querySelector("[data-composer-shell]");
    if (!composer) return;
    const slot = document.createElement("div");
    composer.prepend(slot);
    setShell(slot);
    return () => slot.remove();
  }, []);
  if (!shell) return null;
  return createPortal(
    <div data-audio-study="" className="mx-3 mb-2 flex items-center gap-3 rounded-full border border-circle-ring bg-circle px-4 py-2 text-ink">
      {minimal ? <><AudioLines size={18} />Record a voice note</> : <>
        <Trash2 size={17} /><Play size={18} />
        <div className="flex flex-1 items-center justify-between" aria-label="Voice message">
          {Array.from({ length: 32 }, (_, i) =>
            <span key={i} className="w-0.5 rounded-full bg-accent" style={{ height: 5 + (i * i * 7 % 23) }} />)}
        </div>
        <span className="text-sm">0:18</span>
        <button aria-label="Send audio" className="grid size-9 place-items-center rounded-full bg-accent text-accent-ink"><ArrowUp size={18} /></button>
      </>}
    </div>, shell);
}

function Stage() {
  const [open, setOpen] = useState(current && screen === "topics");
  const chat = screen === "voice" || screen === "topics";
  useEffect(() => { document.documentElement.dataset.phoneReady = screen; }, []);
  return <div className="app-shell-row relative flex h-full bg-app text-ink" data-layout-left="drawer">
    {chat ? <>
      <AppSidebar drawerOpen={open} onDrawerOpenChange={setOpen} composeOpen={false} onCompose={() => {}} drawerAtEveryWidth />
      <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col" data-sidebar-follower="">
        <LayoutFrame botId="main" botListOpen={open} onOpenBotList={() => setOpen(true)}>
          <ChatView bot={team[0]!} />
        </LayoutFrame>
      </div>
      {!current && screen === "topics" && <><div className="absolute inset-0 z-40 bg-ink/30" /><Topics /></>}
      {!current && screen === "voice" && <AudioPreview />}
      {proposal === "a" && screen === "voice" && <style>{' [data-composer-voice-button] {display:none}'}</style>}
    </> : <div className="flex min-w-0 flex-1 flex-col">
      <RoundsHeader botId="main" botListOpen={false} onOpenBotList={() => {}} startRef={() => {}} endRef={() => {}} />
      {screen === "tasks" ? <Tasks /> : <Work />}
      <LayoutTabBar tabs={TABS} tab={screen === "tasks" ? "tasks" : "library"} onTab={() => {}} />
    </div>}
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
