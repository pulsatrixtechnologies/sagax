import { useMemo, useReducer, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

import { AppSidebar } from "../components/AppSidebar";
import { BotAvatar } from "../components/Avatar";
import { ChatView } from "../components/ChatView";
import { LayoutFrame } from "../App.tsx-parts/LayoutFrame";
import { UiCustomizeContextMenu, UiCustomizeProvider } from "../components/ui-customize";
import { loadLocale } from "../lib/i18n";
import { applyInterfacePreset } from "../lib/interface-presets";
import { applySkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type Message } from "../state/store";
import { DotsProfileCard } from "../components/DotsProfileCard";
import { IconRail } from "../components/IconRail";
import { DotsListHead, DotsListFolds } from "../components/DotsList";
import { Cloud, Monitor, Pencil, Scan, FileText, Globe, ChevronRight, Clock, Phone } from "lucide-react";

import "../styles.css";
const PROPOSALS = ["current", "a", "b", "c"] as const;
type Proposal = typeof PROPOSALS[number];
const params = new URLSearchParams(location.search);
const proposalParam = params.get("proposal") ?? "current";
const proposal: Proposal = (PROPOSALS as readonly string[]).includes(proposalParam) ? proposalParam as Proposal : "current";
const lang = "en";
const skinParam = params.get("skin") as SkinId | null;
const skin: SkinId = skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) && String(skinParam).startsWith("dots-")
  ? skinParam
  : "dots-light";
await loadLocale(lang);
applyInterfacePreset("dots");
applySkin(skin);

const at = Date.UTC(2026, 10, 1, 13, 0);
document.cookie = `sagax-gallery-lang=${lang}; path=/; SameSite=Lax`;
const realFetch = window.fetch.bind(window);
const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (url.pathname.endsWith("/task-list")) return reply({ tasks: [{
    id: "walls", botId: "main", title: "Measure walls", state: "doing", createdAt: at, updatedAt: at,
  }] });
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

const screen = params.get("screen");
const current = proposal === "current";
const compact = proposal === "c";
const extended = proposal === "b";
const head = screen === "review" || screen === "profile";
const welcome = screen === "welcome";
const intro = "Hi, I can help plan the spring exhibition. I found your floor plan. Want me to check how many prints fit?";
const thread = welcome ? (current || compact ? [] : [
  line("hello", "bot", intro, 1),
  ...(extended ? [line("next", "bot", "You can also attach a new plan with + or call me from the toolbar.", 2, "hello")] : []),
]) : head ? [
  line("update", "bot", "The east wall has room for six more prints.", 2),
] : [
  line("request", "user", "How much wall space is still available?", 1),
  line("answer", "bot", "The east wall has room for six more prints. I’m checking the other rooms now.", 2, "request"),
];
const team: Bot[] = [
  { ...bot("main", "Main", "Main thread", { chiefOfStaff: true, mascotBody: "squircle", pinned: true, color: "green" }, "", 1),
    description: welcome && compact ? intro : "", messages: thread, activeLeafId: thread.at(-1)?.id } as Bot,
  bot("billing", "Billing", "Billing topic", { color: "pink", mascotBody: "circle", section: "My team" }, "The note is ready for a decision.", 20),
  bot("meeting", "Meeting", "Meeting topic", { color: "orange", mascotBody: "drop", section: "My team" }, "Held until this afternoon.", 40),
  bot("notes", "Notes", "Notes topic", { color: "teal", mascotBody: "blob", section: "My team" }, "Nothing new since yesterday.", 80),
];

const start: AppState = {
  ...initialState,
  connected: true,
  hydrated: true,
  selectedId: "main",
  config: { profile: { name: "Example User" } } as AppState["config"],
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

const pill = "flex items-center gap-2 rounded-full bg-inset px-4 py-2 text-sm font-medium";
const action = "rounded-full bg-ink px-4 py-2 text-sm font-medium text-raised";
function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="mt-5 space-y-2">
    <h3 className="text-[13px] font-semibold text-ink-secondary">{title}</h3>
    {children}
  </section>;
}

function WorkList() {
  return <>
    <IconRail listShown onCompose={() => {}} />
    <aside className="w-[260px] shrink-0 bg-sidebar text-sm text-sidebar-ink">
      <DotsListHead onCompose={() => {}} />
      <div className="px-5">
        {(extended || compact) && team.map(entry =>
          <div key={entry.id} className="flex h-9 items-center gap-3">
            <BotAvatar bot={entry} size={26} />{entry.name}
          </div>)}
        {["On this computer", "Cloud conversations"].map((title, index) =>
          <Section key={title} title={title}>
            {(index ? ["Print estimates", "Opening night", "Frame options"] : ["Measure walls", "Index floor plans"])
              .slice(0, compact ? 1 : 3).map((label, i) =>
                <div key={label} className="flex items-center gap-3 py-2">
                  {index ? <Cloud size={16} /> : <Monitor size={16} />}{label}
                  {!compact && !i && <span className="ml-auto text-xs text-ink-secondary">Active</span>}
                </div>)}
          </Section>)}
        {(extended || compact) && <DotsListFolds />}
      </div>
    </aside>
  </>;
}

function Review() {
  return <>
    <Section title="One-time work">
      <div className="rounded-2xl bg-inset p-4">
        <strong>Measure walls</strong>
        <p className="my-2">Two rooms measured. The west gallery is next.</p>
        <div className="space-y-2 border-l-2 border-hairline pl-3 text-sm">
          <p>May 6 · Imported floor plan</p>
          <p>May 7 · Checked east wall</p>
        </div>
      </div>
      {!compact && <div className="flex items-center justify-between px-2 py-1">Index floor plans <ChevronRight size={16} /></div>}
    </Section>
    <Section title="Recurring work">
      <button className={pill}><Clock size={16} />Friday inventory · Edit schedule</button>
    </Section>
    <Section title="Main task only">
      <button className={pill}>Pause measurements</button>
    </Section>
  </>;
}

function Profile() {
  return <>
    <Section title="Appearance">
      <button className={pill}><Pencil size={15} />Edit name and portrait</button>
      {!compact && <p className="text-sm text-ink-secondary">Character or pet · Shape · Color · Eyes · Glasses · Accessories</p>}
    </Section>
    <Section title="Contact">
      <div className="flex gap-2"><button className={pill}><Phone size={15} />Call</button>
        <button className={pill}>+ Add channel</button></div>
      <p className="text-sm">Set up email · Set up texting</p>
    </Section>
    <Section title="Computers">
      <button className={pill}>Allow this device</button>
      <button className={pill}>Take over cloud session</button>
      <button className={pill}>Revoke connected device…</button>
    </Section>
    <button className="mt-5 text-sm text-danger">Delete profile…</button>
  </>;
}

function HeadPanel() {
  const review = screen === "review";
  return <aside className={compact ? "absolute right-4 top-20 z-40 w-[340px] rounded-3xl bg-raised p-5 text-sm text-ink shadow-xl" :
    "w-[390px] shrink-0 border-l border-hairline bg-raised p-6 text-[15px] text-ink"}>
    <div className="flex items-center gap-3">
      <BotAvatar bot={team[0]} size={48} />
      <div><strong className="text-lg">Main</strong><p className="text-sm text-ink-secondary">@studio-main</p></div>
    </div>
    {extended ? <div className="mt-5 flex gap-2">
      {["Work", "Profile", "Library"].map(label =>
        <button key={label} className={label === (review ? "Work" : "Profile") ? action : pill}>{label}</button>)}
    </div> : <h2 className="mt-6 text-xl font-semibold">{review ? "Work review" : "Profile"}</h2>}
    {review ? <Review /> : <Profile />}
    {extended && <button className={pill + " mt-5"}>Persona settings</button>}
    {compact && <button className={pill + " mt-4"}>{review ? "Profile" : "Recent work"} ›</button>}
  </aside>;
}

function Viewer() {
  const file = screen === "file";
  return <aside className={extended || compact ? "w-[490px] shrink-0 border-l border-hairline bg-inset p-5 text-ink" :
    "flex-1 bg-inset p-8 text-ink"}>
    <div className="mx-auto max-w-[760px]">
      <div className="mb-6 flex items-center gap-3">
        {file ? <FileText size={18} /> : <Globe size={18} />}
        <strong>{file ? "Rooms.pdf" : "Exhibition planner"}</strong>
        <button className={action + " ml-auto flex items-center gap-2"}><Scan size={16} />{file ? "Select area" : "Mark area"}</button>
      </div>
      <div className="rounded-2xl bg-raised p-7 shadow-sm">
        <p className="text-sm text-ink-secondary">{file ? "Installation guide   /   03" : "Exhibitions   /   Spring"}</p>
        <h2 className="mb-8 mt-3 text-3xl font-semibold">Print capacity</h2>
        {["North gallery", "East wall", "West gallery"].map((room,i) =>
          <div key={room} className={i === 1 ? "rounded-xl bg-inset p-4 ring-2 ring-focus" : "p-4"}>
            <div className="mb-3 flex justify-between text-sm"><strong>{room}</strong>{[8,6,12][i]} spaces</div>
            <div className="h-2 rounded-full bg-inset"><div className="h-full rounded-full bg-ink" style={{width: [66,50,100][i]+"%"}} /></div>
          </div>)}
        <p className="mt-8 text-sm text-ink-secondary">Based on a frame width of 60 cm.</p>
      </div>
      <div className={compact ? "mt-3 flex items-center gap-3 rounded-full bg-raised p-3 text-sm" : "mt-5 rounded-2xl bg-raised p-5 shadow-sm"}>
        {!compact && <p className="mb-2 text-sm font-medium text-ink-secondary">Selected area · East wall</p>}
        Can we fit eight narrower prints?
        <button className={action + (compact ? " ml-auto" : " ml-auto mt-4 block")}>Send</button>
      </div>
    </div>
  </aside>;
}

function Stage() {
  const [open, setOpen] = useState(false);
  const viewer = !current && (screen === "browser" || screen === "file");
  return <div data-layout-left="rail" className="app-shell-row relative flex h-dvh min-h-0">
    {screen === "sidebar" && !current ? <WorkList /> :
      <AppSidebar drawerOpen={open} onDrawerOpenChange={setOpen} composeOpen={false} onCompose={() => {}} />}
    {(!viewer || extended || compact) &&
      <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col" data-sidebar-follower="">
        <LayoutFrame botId="main" botListOpen={open} onOpenBotList={() => setOpen(true)}>
          <ChatView bot={team[0]} />
        </LayoutFrame>
        {head && current && <DotsProfileCard bot={team[0]} computer={{ onPatch: () => {} }} slackUrl={null} onClose={() => {}} />}
      </div>}
    {head && !current && <HeadPanel />}
    {viewer && <Viewer />}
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
