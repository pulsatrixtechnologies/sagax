/** Isolated gallery for the shared bot's message bar (issue #6747, review of
 * #6748): a member of an organization server on someone else's bot. The real
 * Composer, and the viewer-override API stubbed in this page: the stub keeps
 * the choice in localStorage, so a reload reads it back like the server would.
 * Synthetic data only. ?skin=<id>&lang=<code>
 * window.__sharedBot.writes logs every PUT the page sends. */
import { StrictMode, useCallback, useMemo, useReducer, useState } from "react";
import { createRoot } from "react-dom/client";
import { Composer } from "../components/Composer";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type InstanceInfo } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");

declare global {
  interface Window {
    __sharedBot: { writes: { method: string; path: string; body: unknown }[] };
  }
}
window.__sharedBot = { writes: [] };

// The server's viewer-bot-overrides.json, stubbed here in localStorage.
const KEY = "gallery-shared-bot-overrides";
interface Override { mode?: string; model?: { instanceId: string; model: string } | null; effort?: string | null; updatedAt: number }
const readStore = (): Record<string, Override> => {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { return {}; }
};
const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

const realFetch = window.fetch.bind(window);
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (url.pathname === "/api/me/bot-overrides") return reply({ overrides: readStore() });
  const put = /^\/api\/me\/bot-overrides\/([^/]+)$/.exec(url.pathname);
  if (put && init?.method === "PUT") {
    const patch = JSON.parse(String(init.body)) as { mode?: string | null; model?: { instanceId: string; model: string } | null };
    const botId = decodeURIComponent(put[1]);
    const all = readStore();
    const next: Override = { ...all[botId], updatedAt: Date.now() };
    // The store's own rule: a mode wins over a leftover pin; a pin clears the mode.
    if ("mode" in patch) {
      if (patch.mode) { next.mode = patch.mode; next.model = null; }
      else delete next.mode;
    }
    if ("model" in patch) { next.model = patch.model ?? null; if (patch.model) delete next.mode; }
    if (!next.mode && !next.model && next.effort === undefined) delete all[botId];
    else all[botId] = next;
    localStorage.setItem(KEY, JSON.stringify(all));
    window.__sharedBot.writes.push({ method: "PUT", path: url.pathname, body: patch });
    return reply({ botId, override: all[botId] ?? null });
  }
  if (url.pathname.startsWith("/api/")) return reply({});
  return realFetch(input, init);
}) as typeof window.fetch;

const instances: InstanceInfo[] = [
  {
    instanceId: "claude", displayName: "Claude", driverKind: "claudeAgent", access: "subscription",
    snapshot: { state: "available", authenticated: true },
    models: {
      default: "sonnet",
      options: [
        { id: "sonnet", label: "Claude Sonnet 4.5" },
        { id: "haiku", label: "Claude Haiku 4.5" },
        { id: "demohost::Demo-Local-Chat", label: "Demo Local Chat", custom: true, local: true, sharedBy: "Ada Nimbus" },
      ],
    },
    capabilities: { effortLevels: ["low", "medium", "high"] },
  },
  {
    instanceId: "grok", displayName: "Grok", driverKind: "grokAgent", access: "subscription",
    snapshot: { state: "available", authenticated: true },
    models: { default: "grok-4", options: [{ id: "grok-4", label: "Grok 4" }] },
    capabilities: { effortLevels: ["low", "medium", "high"] },
  },
] as unknown as InstanceInfo[];

// Someone else's bot: a real owner who is not the signed-in member.
const sharedBot = {
  id: "shared-bot", threadId: "shared-thread", name: "Demo teammate bot", title: "", description: "", color: "green",
  notifications: true, unread: false, busy: false, messages: [], tasks: [],
  ownerUserId: "owner.person",
  modelSelection: { instanceId: "claude", model: "sonnet", auto: true },
} as unknown as Bot;

const start: AppState = {
  ...initialState,
  connected: true,
  selectedId: "shared-bot",
  bots: [sharedBot],
  instances,
  config: {
    features: {},
    profile: { name: "Demo member" },
    onboarding: { completedAt: 1, launchMode: "solo" },
    viewer: { canCreateBots: true, botsReadOnly: false, operator: false, role: "member", principalId: "member.person" },
  } as unknown as AppState["config"],
};

// The real reducer, minus actions this server-less fixture cannot satisfy.
function galleryReducer(state: AppState, action: Action): AppState {
  try {
    return reducer(state, action);
  } catch {
    return state;
  }
}

function Gallery() {
  const [state, apply] = useReducer(galleryReducer, start);
  const [, setTick] = useState(0);
  const dispatch = useCallback((action: Action) => { apply(action); setTick((n) => n + 1); }, []);
  const value = useMemo(() => ({ state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} }), [state, dispatch]);
  const bot = state.bots.find((entry) => entry.id === "shared-bot")!;
  return (
    <BotEditorStore value={value as never}>
      <div data-gallery-shared-composer="" className="flex h-dvh items-end justify-center bg-app p-6">
        <div className="w-[760px]"><Composer bot={bot} /></div>
      </div>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);