import { useEffect, useMemo, useReducer, useState } from "react";
import { createRoot } from "react-dom/client";

import { AppSidebar } from "../components/AppSidebar";
import { ChatView } from "../components/ChatView";
import { ModelPicker } from "../components/ModelPicker";
import { LayoutFrame } from "../App.tsx-parts/LayoutFrame";
import { UiCustomizeContextMenu, UiCustomizeProvider } from "../components/ui-customize";
import { loadLocale } from "../lib/i18n";
import { applyInterfacePreset } from "../lib/interface-presets";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type Message } from "../state/store";
import "../styles.css";
import { ArrowLeft, MessagesSquare } from "lucide-react";
import { applySkin } from "../lib/skins";

const params = new URLSearchParams(location.search);
const proposal = params.get("proposal") ?? "current";
const lang = "en";
await loadLocale(lang);
applyInterfacePreset("grok");
applySkin(params.get("skin") === "reference-dark" ? "reference-dark" : "reference-light");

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


const current = proposal === "current";
const result: Message = {
  ...line("result", "bot", "April: 840 units sold, 24 returned.", 1, current ? "request" : undefined),
  reactions: [{ emoji: "👍", actors: [{ id: "viewer", kind: "person", name: "You" }], at }],
};
const stock = "There are 320 units in stock and 600 due on Friday.";
const thread: Message[] = [
  ...(current ? [line("request", "user", "Summarize April sales for the review.", 0)] : []),
  result,
  ...(current ? [
    line("next", "user", "Check inventory for May, too.", 2, "result"),
    line("stock", "bot", stock, 3, "next"),
  ] : []),
  { ...line("edit", "user", "Exclude returns and show the net total first.", 4, current ? "stock" : "result"),
    ...(current ? { replyToId: "result" } : {}) },
  line("revision", "bot", "April net sales: **816 units**. I subtracted 24 returns from 840 units sold.", 5, "edit"),
  line("follow", "user", "Add the March comparison.", 6, "revision"),
  line("summary", "bot", "April net sales rose **8.8%**, from 750 to 816 units.", 7, "follow"),
];

const sales = {
  id: "main", threadId: "t-main", name: "Sales", title: "Review", description: "",
  notifications: true, color: "green", unread: false, chiefOfStaff: true, mascotBody: "squircle", pinned: true,
  modelSelection: { instanceId: "gallery", model: "m" },
  messages: thread, activeLeafId: thread.at(-1)?.id,
  tasks: [{ threadId: "t-main", title: "General", createdAt: at, updatedAt: at + 7 * 60_000 }],
} as Bot;

const start: AppState = {
  ...initialState,
  connected: true,
  hydrated: true,
  selectedId: "main",
  config: { profile: { name: "You" } } as AppState["config"],
  bots: [sales],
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

function Scope() {
  if (current) return null;
  return (
    <>
      <header className="flex items-center gap-4 border-b border-hairline px-6 py-3 text-sm text-ink">
        <a href={`?proposal=current&skin=${document.documentElement.dataset.skin}`} className="flex items-center gap-2"><ArrowLeft size={16} />Conversation</a>
        {proposal === "c" ? <strong>Replies</strong> : (
          <>
            <div className="flex items-center gap-2 border-l border-hairline pl-4">
              <MessagesSquare size={16} /><strong>April sales</strong>
              <span>4 replies</span>
            </div>
            {proposal === "b" && <div className="ml-auto"><ModelPicker bot={sales} threadId={sales.threadId} listChip modes={false} /></div>}
          </>
        )}
      </header>
      {proposal === "b" && (
        <div className="flex items-center gap-4 border-b border-hairline bg-panel px-6 py-3 text-sm text-ink">
          <strong>Latest in conversation</strong>
          <span>{stock}</span>
        </div>
      )}
    </>
  );
}

function Stage() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  useEffect(() => {
    document.documentElement.setAttribute("data-thread-replies-ready", proposal);
  }, []);
  return (
    <div className="app-shell-row relative flex h-dvh min-h-0" data-layout-left="bots">
      <AppSidebar drawerOpen={drawerOpen} onDrawerOpenChange={setDrawerOpen} composeOpen={false} onCompose={() => {}} />
      <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col" data-sidebar-follower="">
        <Scope />
        <LayoutFrame botId="main" botListOpen={drawerOpen} onOpenBotList={() => setDrawerOpen(true)}>
          <ChatView bot={sales} />
        </LayoutFrame>
      </div>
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
