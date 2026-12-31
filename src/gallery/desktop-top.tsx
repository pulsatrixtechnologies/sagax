// Synthetic desktop shell for the headless panel interaction test.
import { useEffect, useReducer, useState } from "react";
import { createRoot } from "react-dom/client";
import { startCall } from "../lib/call";
import { publishLiveCall, type CallControls } from "../lib/voice-mode/live-call-store";
import type { CallState } from "../lib/voice-mode/call-machine";
import { RetroChromeSlot } from "../components/RetroChromeHost";
import { DesktopStrip } from "../components/DesktopCapabilities";
import { AppSidebar } from "../components/AppSidebar";
import { ChatView } from "../components/ChatView";
import { LayoutFrame } from "../App.tsx-parts/LayoutFrame";
import { BotSettingsDialog } from "../components/BotSettingsDialog";
import { WindowCaptionButtons } from "../components/WindowCaptionButtons";
import { UiCustomizeChrome, UiCustomizeContextMenu, UiCustomizeProvider } from "../components/ui-customize";
import { applyInterfacePreset } from "../lib/interface-presets";
import { applySkin, type SkinId } from "../lib/skins";
import { useInterfaceLayout } from "../lib/interface-layout";
import { loadLocale } from "../lib/i18n";
import { installOverlayScrollbars } from "../lib/overlay-scrollbars";
import { BotEditorStore, initialState, reducer, StreamingPreview, type AppState, type Bot } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const preset = (["grok", "claude", "dots"] as const).find(id => id === params.get("layout")) ?? "sagax";
const open = params.get("panel") !== "closed";

applyInterfacePreset(preset);
applySkin((params.get("skin") ?? "pulsatrix-light") as SkinId);
await loadLocale(params.get("locale") ?? "en");
if (params.has("longThread")) installOverlayScrollbars();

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
const reef = fixture("reef", params.has("longName") ? "Coastal studies and exhibition planning" : "Reef", "teal", "Exhibition plan");
if (params.has("greeting")) {
  reef.messages = [];
  delete reef.activeLeafId;
}
if (params.has("longThread")) {
  const count = Number(params.get("longThread")) || 16;
  reef.messages = Array.from({ length: count }, (_, i) => ({
    id: "long"+i, ...(i ? { parentId: "long"+(i - 1) } : {}), role: i % 2 ? "bot" : "user", kind: "text",
    text: i % 6 === 5 ? "Done." : i % 2 ? "The six coastal studies are framed. The two forest prints still need labels, and the west wall has room for both. ".repeat(count > 16 && i % 6 === 1 ? 8 : 1).trim() : "Which prints are ready?", at: at + i * 1000,
  }));
  reef.activeLeafId = "long"+(count - 1);
}
if (params.has("pin")) reef.pinnedMessageId = reef.messages[0]!.id;
if (params.has("active")) {
  reef.visibility = { people: ["demo"] };
  const callState: CallState = { phase: "listening", muted: false, botBusy: false, botAudible: false, ducked: false, duplex: false, backgroundWork: false };
  const controls = {
    analysers: { mic: null, bot: null }, enrolled: false, current: callState,
    setMuted() {}, pushToTalk() {}, interrupt() {}, hold() {}, resume() {}, enroll: async () => false, forgetVoice() {},
  } as unknown as CallControls;
  const botId = params.get("active") === "own" ? reef.id : "fold";
  startCall(botId);
  publishLiveCall({
    botId, call: controls, state: callState, realtime: true, startedAt: Date.now() - 20000,
    heard: "", caption: "", note: null, notice: null, transcript: [], metrics: {}, retry() {},
  });
}
const store = {
  state: { ...initialState, connected: true, hydrated: true, selectedId: reef.id, settingsOpen: open,
    bots: [reef, fixture("fold", "Fold", "orange", "Paper samples"), fixture("hue", "Hue", "pink", "Colour tests")],
    config: { profile: { name: "Demo" } },
    instances: [{ instanceId: "gallery", driverKind: "codex", displayName: "Gallery", snapshot: { state: "available" }, models: { options: [{ id: "m", label: "Gallery model" }] } }],
  },
  flushBotPatches: async () => reef, refreshInstances: async () => {}, refreshModels: async () => {},
};

function DesktopGallery() {
  const layout = useInterfaceLayout();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [kept, dispatch] = useReducer(reducer, store.state as unknown as AppState);
  const [bot, setBot] = useState(reef);
  const [reply, setReply] = useState("");
  const [offline, setOffline] = useState(false);
  const state = { ...kept, connected: !offline, everConnected: true, disconnectedAt: offline ? at : null, bots: kept.bots.map(item => item.id === bot.id ? bot : item) };
  // What a server would do to the open conversation, for the browser suites.
  useEffect(() => {
    const drive = (event: Event) => {
      const { send, write, find, offline } = (event as CustomEvent<{ send?: string; write?: string; offline?: boolean; find?: { messageId: string; matchText?: string } }>).detail;
      if (send) setBot(current => {
        const id = "sent"+current.messages.length;
        return { ...current, activeLeafId: id, messages: [...current.messages, { id, parentId: current.activeLeafId, role: "user", kind: "text", text: send, at: Date.now() }] } as Bot;
      });
      if (write !== undefined) setReply(write);
      if (offline !== undefined) setOffline(offline);
      if (find) dispatch({ type: "focusMessage", threadId: bot.threadId, ...find });
    };
    window.addEventListener("gallery-thread", drive);
    return () => window.removeEventListener("gallery-thread", drive);
  }, [bot.threadId]);
  return (
    <StreamingPreview streaming={reply ? { [bot.threadId]: reply } : {}}>
    <BotEditorStore value={{ ...store, state, dispatch } as never}>
      <div className="relative flex h-full flex-col bg-app text-ink">
        <DesktopStrip>
          <RetroChromeSlot slot="top" />
          <div className="app-shell-row relative flex min-h-0 flex-1" data-layout-left={layout.left}>
            <AppSidebar drawerOpen={drawerOpen} onDrawerOpenChange={setDrawerOpen} composeOpen={false} onCompose={() => {}} />
            <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col" data-sidebar-follower="">
              <LayoutFrame>
                <ChatView bot={bot} />
              </LayoutFrame>
            </div>
            {state.settingsOpen && <BotSettingsDialog bot={bot} />}
          </div>
        </DesktopStrip>
        <WindowCaptionButtons visible={window.ogb?.platform === "win32"} />
      </div>
    </BotEditorStore>
    </StreamingPreview>
  );
}

// The same mode chrome the app mounts (App.tsx), so a capture can open the
// mode the way a person does: right click, then the menu's Customize row.
createRoot(document.getElementById("root")!).render(
  <UiCustomizeProvider>
    <DesktopGallery />
    <UiCustomizeChrome />
    <UiCustomizeContextMenu />
  </UiCustomizeProvider>,
);
