/** Desktop-window mockups for the duet preset (gallery only).
 * Does not change INTERFACE_LAYOUTS or any running screen.
 * Captured by scripts/capture/duet-desktop-mockups.mjs. Names are synthetic.
 *
 * ?proposal=current|a|b|c (default current)
 * &skin=duet-light|duet-dark (default duet-light)
 * &lang=en|fr (default en)
 *
 * At or above the app's phone boundary the proposal draws. Below it, every
 * proposal draws today's phone layout (drawer, rounds, tabs under the
 * composer, centred column). */
import { useEffect, useMemo, useReducer, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

import { AppSidebar } from "../components/AppSidebar";
import { BotAvatar } from "../components/Avatar";
import { ChatView } from "../components/ChatView";
import { LayoutLibraryView, LayoutTabBar, type LayoutTab } from "../components/LayoutTabBar";
import { ModelPicker } from "../components/ModelPicker";
import { TasksView } from "../components/TasksView";
import { LayoutFrame } from "../App.tsx-parts/LayoutFrame";
import { UiCustomizeContextMenu, UiCustomizeProvider } from "../components/ui-customize";
import { cn } from "../lib/cn";
import { loadLocale } from "../lib/i18n";
import { applyInterfacePreset } from "../lib/interface-presets";
import { applySkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { SIDEBAR_DEFAULT_WIDTH, SIDEBAR_DRAWER_BELOW } from "../lib/sidebar-preferences";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type Message } from "../state/store";
import { useStoreDispatch, useStoreSelector } from "../state/store-selector";
import "../styles.css";

const PROPOSALS = ["current", "a", "b", "c"] as const;
type Proposal = (typeof PROPOSALS)[number];
const TABS: readonly LayoutTab[] = ["chat", "tasks", "library"];

const params = new URLSearchParams(location.search);
const proposalParam = params.get("proposal") ?? "current";
const proposal: Proposal = (PROPOSALS as readonly string[]).includes(proposalParam) ? proposalParam as Proposal : "current";
const lang = params.get("lang") === "fr" ? "fr" : "en";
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
  tasks: [{ threadId: `t-${id}`, title: "General", createdAt: at, updatedAt: at + minute * 60_000 }],
  ...extra,
} as Bot);

const team: Bot[] = [
  { ...bot("main", "Main", "Main thread", { chiefOfStaff: true, mascotBody: "squircle", pinned: true, color: "green" }, "", 1),
    messages: thread, activeLeafId: thread.at(-1)?.id } as Bot,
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

const MOCKUP_CSS = `
  html, body, #root { height: 100%; margin: 0; }
  [data-duet-desktop="c"][data-duet-wide="1"] [data-layout-frame] > .window-drag { order: 0; }
  [data-duet-desktop="c"][data-duet-wide="1"] [data-layout-tabs] { order: 1; }
  [data-duet-desktop="c"][data-duet-wide="1"] [data-layout-column] { order: 2; }
  [data-duet-desktop="c"][data-duet-wide="1"] [data-rounds-menu] { display: none; }
`;

function useWideWindow(): boolean {
  const query = `(min-width: ${SIDEBAR_DRAWER_BELOW}px)`;
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const apply = () => setWide(media.matches);
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [query]);
  return wide;
}

function useSelectedBot(): Bot | undefined {
  return useStoreSelector((current) => current.bots.find((entry) => entry.id === current.selectedId));
}

/** Today's duet window: a drawer at every width, rounds, a centred column, tabs under the composer. */
function CurrentDuet() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const selected = useSelectedBot();
  return (
    <div className="app-shell-row relative flex h-dvh min-h-0" data-layout-left="drawer">
      <AppSidebar drawerOpen={drawerOpen} onDrawerOpenChange={setDrawerOpen} composeOpen={false} onCompose={() => {}} drawerAtEveryWidth />
      <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col">
        <LayoutFrame botId={selected?.id} botListOpen={drawerOpen} onOpenBotList={() => setDrawerOpen(true)}>
          {selected ? <ChatView bot={selected} /> : null}
        </LayoutFrame>
      </div>
    </div>
  );
}

/** Minimum wide window: the same frame, with the real sidebar in the flow and the tab bar above the thread. */
function WideMinimum() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const selected = useSelectedBot();
  return (
    <div className="app-shell-row relative flex h-dvh min-h-0" data-layout-left="bots">
      <AppSidebar drawerOpen={drawerOpen} onDrawerOpenChange={setDrawerOpen} composeOpen={false} onCompose={() => {}} drawerAtEveryWidth={false} />
      <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col">
        <LayoutFrame botId={selected?.id} botListOpen={drawerOpen} onOpenBotList={() => setDrawerOpen(true)}>
          {selected ? <ChatView bot={selected} /> : null}
        </LayoutFrame>
      </div>
    </div>
  );
}

function ChannelButton({ bot: entry, selected, onPick }: { bot: Bot; selected: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      data-duet-channel={entry.id}
      aria-current={selected ? "page" : undefined}
      onClick={onPick}
      className={cn(
        "flex h-[54px] w-full items-center rounded-[12px] px-3 text-left outline-none focus-visible:ring-1 focus-visible:ring-accent/60",
        selected ? "bg-sidebar-selected" : "hover:bg-sidebar-hover",
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-medium text-ink">{entry.title}</span>
        <span className="block truncate text-[12px] text-ink-secondary">{entry.name}</span>
      </span>
    </button>
  );
}

function ChannelColumn({ proposal, onPick }: { proposal: "a" | "b"; onPick: () => void }) {
  const dispatch = useStoreDispatch();
  const bots = useStoreSelector((current) => current.bots);
  const selectedId = useStoreSelector((current) => current.selectedId);
  const selected = bots.find((entry) => entry.id === selectedId);
  const pick = (id: string) => {
    dispatch({ type: "select", id });
    onPick();
  };
  return (
    <aside
      data-duet-channels=""
      aria-label="Channels"
      className="flex h-full shrink-0 flex-col border-r border-sidebar-pane-edge bg-sidebar"
      style={{ width: SIDEBAR_DEFAULT_WIDTH }}
    >
      <h2 className="px-4 pb-1 pt-4 text-[12px] font-medium text-ink-secondary">Channels</h2>
      <div className="flex flex-col gap-0.5 px-2">
        {bots.map((entry) => (
          <ChannelButton key={entry.id} bot={entry} selected={entry.id === selectedId} onPick={() => pick(entry.id)} />
        ))}
      </div>
      {proposal === "b" && (
        <div data-duet-bots="" className="mt-3 flex min-h-0 flex-1 flex-col border-t border-sidebar-pane-edge">
          <h2 className="px-4 pb-1 pt-3 text-[12px] font-medium text-ink-secondary">Bots</h2>
          <div className="flex flex-col gap-0.5 px-2">
            {bots.map((entry) => (
              <button
                key={entry.id}
                type="button"
                data-duet-bot={entry.id}
                onClick={() => pick(entry.id)}
                className={cn(
                  "flex h-[54px] w-full items-center gap-2.5 rounded-[12px] px-2 text-left outline-none focus-visible:ring-1 focus-visible:ring-accent/60",
                  entry.id === selectedId ? "bg-sidebar-selected" : "hover:bg-sidebar-hover",
                )}
              >
                <BotAvatar bot={entry} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium text-ink">{entry.name}</span>
                  <span className="block truncate text-[12px] text-ink-secondary">{entry.title}</span>
                </span>
              </button>
            ))}
          </div>
          {selected && (
            <div data-duet-model="" className="mt-auto px-3 pb-4 pt-2">
              <ModelPicker bot={selected} threadId={selected.threadId} listChip modes={false} />
            </div>
          )}
        </div>
      )}
    </aside>
  );
}

/** Wide proposals A and B: a channel column, the real tab bar above the thread, the real conversation at the window's width. */
function DesktopProposal({ proposal }: { proposal: "a" | "b" }) {
  const selected = useSelectedBot();
  const [tab, setTab] = useState<LayoutTab>("chat");
  return (
    <div className="flex h-dvh min-h-0" data-layout-left="channels">
      <ChannelColumn proposal={proposal} onPick={() => setTab("chat")} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-app [&_.content-topbar-strip]:hidden">
        <LayoutTabBar tabs={TABS} tab={tab} onTab={setTab} />
        {tab === "chat" && selected ? <ChatView bot={selected} /> : null}
        {tab === "tasks" ? <TasksView onOpen={() => setTab("chat")} /> : null}
        {tab === "library" ? <LayoutLibraryView /> : null}
      </div>
    </div>
  );
}

function Stage() {
  const wide = useWideWindow();
  useEffect(() => {
    document.documentElement.setAttribute("data-duet-desktop-ready", `${proposal}-${wide ? "wide" : "phone"}`);
  }, [wide]);
  let child: ReactNode;
  if (proposal === "current" || !wide) child = <CurrentDuet />;
  else if (proposal === "c") child = <WideMinimum />;
  else child = <DesktopProposal proposal={proposal} />;
  return (
    <div className="h-dvh" data-duet-desktop={proposal} data-duet-wide={wide ? "1" : "0"}>
      <style>{MOCKUP_CSS}</style>
      {child}
    </div>
  );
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
