// Static Windows studies. The page supplies only a platform hint, no native bridge.
import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { Ellipsis, PanelRightClose, PanelRightOpen, Settings, ArrowLeft, ArrowRight } from "lucide-react";
import { AppSidebar } from "../components/AppSidebar";
import { ChatView } from "../components/ChatView";
import { LayoutFrame } from "../App.tsx-parts/LayoutFrame";
import { BotSettingsDialog } from "../components/BotSettingsDialog";
import { WindowCaptionButtons } from "../components/WindowCaptionButtons";
import { UiCustomizeProvider } from "../components/ui-customize";
import { applyInterfacePreset } from "../lib/interface-presets";
import { applySkin, type SkinId } from "../lib/skins";
import { INTERFACE_LAYOUTS } from "../lib/interface-layout";
import { CIRCLE_BUTTON, CIRCLE_ICON, CIRCLE_LABEL } from "../lib/circle-button";
import { loadLocale } from "../lib/i18n";
import { BotEditorStore, initialState, type Bot } from "../state/store";
import "../styles.css";
import "./top-area-mockups.css";

const params = new URLSearchParams(location.search);
const preset = (["grok", "claude", "dots"] as const).find(id => id === params.get("layout")) ?? "sagax";
const layout = INTERFACE_LAYOUTS[preset];
function subscribe(change: () => void) {
  window.addEventListener("hashchange", change);
  return () => window.removeEventListener("hashchange", change);
}
const readProposal = () => location.hash.slice(1) || "current";
const open = params.get("panel") !== "closed";

applyInterfacePreset(preset);
applySkin((params.get("skin") ?? "pulsatrix-light") as SkinId);
await loadLocale("en");

const fetchAsset = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.href);
  if (!url.pathname.startsWith("/api/")) return fetchAsset(input, init);
  return Response.json({ profile: { name: "Demo" }, live: [], doneToday: [], team: [], recent: [], items: [], tasks: [], setup: [], files: [], pages: [], artifacts: [], subagents: [], launchedAgents: [] });
};
window.EventSource = class { close() {} addEventListener() {} removeEventListener() {} } as unknown as typeof EventSource;

const at = Date.now() - 600000;
function fixture(id: string, name: string, color: Bot["color"], topic: string): Bot {
  const threadId = "thread-" + id;
  return {
    id, name, threadId, color, title: "Studio", description: "", notifications: true, unread: false,
    modelSelection: { instanceId: "gallery", model: "m" },
    tasks: [{ threadId, title: topic, createdAt: at, updatedAt: at + 50000 }],
    messages: preset === "dots" ? [
      { id: id+"4", role: "bot", kind: "text", text: id === "reef" ? "The six coastal studies are ready." : topic, at },
    ] : [
      { id: id+"1", role: "user", kind: "text", text: "Which prints are ready for the exhibition?", at },
      { id: id+"2", parentId: id+"1", role: "bot", kind: "text", text: "The six coastal studies are framed. The two forest prints still need labels.", at: at + 30000 },
      { id: id+"3", parentId: id+"2", role: "user", kind: "text", text: "Keep the coastal studies together on the west wall.", at: at + 40000 },
      { id: id+"4", parentId: id+"3", role: "bot", kind: "text", text: id === "reef" ? "Plan updated." : topic, at: at + 50000 },
    ], activeLeafId: id+"4",
  } as Bot;
}
const bot = fixture("reef", "Reef", "teal", "Exhibition plan");
const store = {
  state: { ...initialState, connected: true, hydrated: true, selectedId: bot.id, settingsOpen: open,
    bots: [bot, fixture("fold", "Fold", "orange", "Paper samples"), fixture("hue", "Hue", "pink", "Colour tests")],
    config: { profile: { name: "Demo" } },
    instances: [{ instanceId: "gallery", driverKind: "codex", displayName: "Gallery", snapshot: { state: "available" }, models: { options: [{ id: "m", label: "Gallery model" }] } }],
  },
  dispatch: () => {}, flushBotPatches: async () => bot, refreshInstances: async () => {}, refreshModels: async () => {},
};

function Tools({ proposal }: { proposal: string }) {
  const Toggle = open ? PanelRightClose : preset === "grok" ? Settings : PanelRightOpen;
  const label = open ? "Hide details" : "Details";
  return <div data-study-tools="" className="absolute right-3 top-2 z-30 flex items-center gap-2">
    {proposal === "b" && <button className={CIRCLE_LABEL}><Ellipsis {...CIRCLE_ICON}/>Tools</button>}
    {preset !== "dots" && <button aria-label={label} className={preset === "sagax" ? CIRCLE_LABEL : CIRCLE_BUTTON}>
      <Toggle {...CIRCLE_ICON}/>{preset === "sagax" && label}
    </button>}
  </div>;
}

function Study() {
  const proposal = useSyncExternalStore(subscribe, readProposal);
  const separate = proposal === "a" || proposal === "b";
  return <div className="relative flex h-full flex-col bg-app text-ink" data-study={proposal} data-preset={preset}>
    {separate && <div data-window-drag="" className="h-[28px] shrink-0 border-b border-hairline bg-panel"/>}
    <div className="app-shell-row relative flex min-h-0 flex-1" data-layout-left={layout.left}>
      <AppSidebar drawerOpen={false} onDrawerOpenChange={() => {}} composeOpen={false} onCompose={() => {}} drawerAtEveryWidth={layout.left === "drawer"} />
      <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col" data-sidebar-follower="">
        <LayoutFrame botId={bot.id} botListOpen={false} onOpenBotList={() => {}}>
          <ChatView bot={bot}/>
        </LayoutFrame>
        {separate && <Tools proposal={proposal}/>}
        {separate && preset === "grok" && <div data-study-tools="" className="absolute left-3 top-2 z-30 flex gap-1">
          <button className={CIRCLE_BUTTON}><ArrowLeft {...CIRCLE_ICON}/></button>
          <button className={CIRCLE_BUTTON}><ArrowRight {...CIRCLE_ICON}/></button>
        </div>}
      </div>
      {open && <BotSettingsDialog bot={bot}/>}
    </div>
    <WindowCaptionButtons visible/>
  </div>;
}

createRoot(document.getElementById("root")!).render(
  <UiCustomizeProvider><BotEditorStore value={store as never}><Study/></BotEditorStore></UiCustomizeProvider>,
);
// Mark clear spans only. Exclude entire control groups, including the gaps
// inside a no-drag row, and ignore narrow slivers beside buttons.
function markGrips() {
  document.querySelectorAll(".study-grip").forEach(node => node.remove());
  const controls = Array.from(document.querySelectorAll(
    'button, [role="button"], [data-chat-header-center], [data-chathead-controls], [data-study-tools], .window-no-drag',
  ), node => node.getBoundingClientRect()).filter(rect => rect.width && rect.top < 100).sort((a, b) => a.left - b.left);
  for (const region of document.querySelectorAll("[data-window-drag], .window-drag, .content-topbar")) {
    const box = region.getBoundingClientRect();
    if (box.top >= 90 || box.height < 16 || box.height > 90) continue;
    let start = box.left;
    function outline(end: number) {
      if (end - start < 48) return;
      const grip = document.createElement("div");
      grip.className = "study-grip";
      Object.assign(grip.style, { left: start + 6 + "px", width: end - start - 12 + "px",
        top: box.top + 5 + "px", height: box.height - 10 + "px" });
      document.body.append(grip);
    }
    for (const rect of controls) {
      if (rect.bottom <= box.top || rect.top >= box.bottom || rect.left >= box.right) continue;
      outline(rect.left);
      start = Math.max(start, rect.right);
    }
    outline(box.right);
  }
}
requestAnimationFrame(async () => {
  await document.fonts.ready;
  markGrips();
  window.addEventListener("resize", markGrips);
  window.addEventListener("hashchange", () => requestAnimationFrame(markGrips));
  document.documentElement.dataset.topAreaReady = preset;
});
