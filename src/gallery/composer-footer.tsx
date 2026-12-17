/** Gallery for headless captures of the composer's footer row (#8107): a long
 * message wraps over the full width of the box while the controls sit below
 * it, the + bottom-left and the action bar bottom-right. The real Composer.
 * Synthetic data only. ?skin=<id>&lang=<code> */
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

const realFetch = window.fetch.bind(window);
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (url.pathname.startsWith("/api/")) {
    return new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } });
  }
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
      ],
    },
    capabilities: { effortLevels: ["low", "medium", "high"] },
  },
] as unknown as InstanceInfo[];

const bot = {
  id: "demo-bot", threadId: "demo-thread", name: "Demo bot", title: "", description: "", color: "green",
  notifications: true, unread: false, busy: false, messages: [], tasks: [],
  modelSelection: { instanceId: "claude", model: "sonnet", auto: true },
} as unknown as Bot;

const start: AppState = {
  ...initialState,
  connected: true,
  selectedId: "demo-bot",
  bots: [bot],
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
  return (
    <BotEditorStore value={value as never}>
      <div data-gallery-composer-footer="" className="flex h-dvh items-end justify-center bg-app p-6">
        {/* ?w= sets the box width: wide captures and narrow ones both go
            through scripts/capture/composer-footer.mjs (#8107) */}
        <div style={{ width: Number(params.get("w") ?? 760) }}><Composer bot={bot} /></div>
      </div>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);