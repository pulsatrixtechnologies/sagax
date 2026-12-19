// The approval card under a confirm dialog (#8497): the app shell on a
// synthetic store with one pending approval card in the conversation, and the
// presets section in a right drawer. One setting is moved so the screen says
// Custom, hence a tile click opens the confirm dialog over the card. Captured
// by scripts/capture/approval-under-confirm.mjs. Every name is synthetic.
// Not shipped in the app.
//
// ?preset=sagax|claude|grok|duet|dots (default sagax)
// &skin=<id> (pulsatrix-light for light, pulsatrix for dark)
// &lang=fr|en (default fr)
import { useMemo, useReducer } from "react";
import { createRoot } from "react-dom/client";

import { AppSidebar } from "../components/AppSidebar";
import { ChatView } from "../components/ChatView";
import { InterfacePresets } from "../components/settings/InterfacePresets";
import { ConfirmProvider } from "../components/ConfirmProvider";
import { applyInterfacePreset, INTERFACE_PRESETS, INTERFACE_PRESET_IDS, type InterfacePresetId } from "../lib/interface-presets";
import { loadLocale } from "../lib/i18n";
import { botReplyBubbles } from "../lib/bot-reply-bubbles";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type Message } from "../state/store";
import { useStoreSelector } from "../state/store-selector";
import "../styles.css";

const params = new URLSearchParams(location.search);
const presetParam = params.get("preset") as InterfacePresetId | null;
const preset = presetParam && (INTERFACE_PRESET_IDS as readonly string[]).includes(presetParam) ? presetParam : "sagax";
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "fr");
// Wear the preset, then flip the reply bubbles it does not already wear:
// every preset is compared on that setting, so the screen says Custom and a
// tile click asks first, whatever the preset: the confirm dialog of the issue.
applyInterfacePreset(preset);
botReplyBubbles.set(INTERFACE_PRESETS[preset].bubbles === "on" ? "off" : "on");

const realFetch = window.fetch.bind(window);
const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (url.pathname === "/api/config") return reply({ profile: { name: "Example User" } });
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

const at = Date.UTC(2026, 10, 1, 13, 0);
const fr = (params.get("lang") ?? "fr") === "fr";
const approvalMessage = {
  id: "approval1", role: "bot", kind: "options", at: at + 9 * 60_000,
  card: {
    title: fr ? "Créer une saisie de temps dans Example Desk" : "Create a time entry in Example Desk",
    subtitle: fr ? "Écrire une entrée de temps pour le billet 4824." : "Write a time entry for ticket 4824.",
    tool: "write", toolInput: JSON.stringify({ resource: "time/entries", operation: "create", ticket: 4824 }),
    options: ["Allow", "Deny"], requestId: "request-8497",
    ownerRule: { tool: "write", scope: { resource: "time/entries" }, description: fr ? "Écrire les saisies de temps du billet" : "Write the ticket's time entries" },
  },
} as unknown as Message;
const line = (id: string, role: Message["role"], text: string, minute: number): Message =>
  ({ id, role, kind: "text", text, at: at + minute * 60_000 }) as Message;
const conversation: Message[] = [line("u0", "user", fr ? "Peux-tu créer la saisie ?" : "Can you create the entry?", 8), approvalMessage];
const team: Bot[] = [
  {
    id: "atlas", threadId: "t-atlas", name: "Atlas", title: fr ? "Opérations du centre de services" : "Service desk operations", description: "",
    notifications: true, color: "pink", unread: false, section: "My team",
    modelSelection: { instanceId: "gallery", model: "m" },
    messages: conversation, activeLeafId: conversation.at(-1)?.id,
    tasks: [{ threadId: "t-atlas", title: fr ? "Général" : "General", createdAt: at, updatedAt: at }],
  } as Bot,
];
const start: AppState = {
  ...initialState,
  connected: true,
  hydrated: true,
  selectedId: "atlas",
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

function ShellRow() {
  const selected = useStoreSelector((current) => current.bots.find((entry) => entry.id === current.selectedId));
  return (
    <div className="flex h-dvh flex-col" data-gallery="approval-under-confirm" data-preset={preset}>
      <div className="app-shell-row relative flex min-h-0 flex-1">
        <AppSidebar drawerOpen={false} onDrawerOpenChange={() => {}} composeOpen={false} onCompose={() => {}} />
        <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col">
          {selected ? <ChatView bot={selected} /> : null}
        </div>
      </div>
      <aside className="fixed right-0 top-0 z-40 flex h-full w-[420px] flex-col gap-2 overflow-y-auto bg-panel p-4" data-presets-drawer="">
        <ConfirmProvider>
          <InterfacePresets />
        </ConfirmProvider>
      </aside>
    </div>
  );
}

function Gallery() {
  const [state, apply] = useReducer(galleryReducer, start);
  const dispatch = useMemo(() => (action: Action) => apply(action), []);
  const value = useMemo(() => ({ state, dispatch, ...commands }), [state, dispatch]);
  return (
    <BotEditorStore value={value as never}>
      <ShellRow />
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<Gallery />);