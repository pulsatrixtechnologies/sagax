/** The real Composer in a frame of a chosen width, for the one-row sweep of the
 * compact message bar (#10143): scripts/testing/composer-one-row-ui.e2e.test.ts
 * and headless captures. No server: the plan read answers from this file, and
 * the Mac's dictation is a stand-in that hears nothing. Invented names. Not
 * shipped in the app.
 * ?skin=<id>&lang=<code>&width=<frame px>&name=long|<model label>&usage=0&tokens=<used, of 200000>
 * &layout=sagax|claude|grok|dots&bar=compact|expanded
 * A script resizes the frame by its style ([data-one-row-frame]). */
import { StrictMode, useCallback, useMemo, useReducer, useState } from "react";
import { createRoot } from "react-dom/client";

import { Composer } from "../components/Composer";
import { DesktopCapabilitiesProvider } from "../components/DesktopCapabilities";
import { initialDesktopCapabilities } from "../lib/desktop";
import { interfaceLayoutChoice, messageBar, INTERFACE_LAYOUT_IDS, type InterfaceLayoutId } from "../lib/interface-layout";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { createPlanReports, PlanReports } from "../state/plan-reports";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type InstanceInfo } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");
const layout = params.get("layout") as InterfaceLayoutId | null;
interfaceLayoutChoice.set(layout && (INTERFACE_LAYOUT_IDS as readonly string[]).includes(layout) ? layout : "sagax");
messageBar.set(params.get("bar") === "expanded" ? "expanded" : "compact");

// The Mac's own dictation, as the desktop app's bridge offers it.
Object.assign(window, {
  ogb: {
    platform: "darwin",
    getCapabilities: async () => initialDesktopCapabilities(),
    speechStart: async () => {},
    speechStop: async () => {},
    onSpeechTranscript: () => () => {},
    onSpeechEnd: () => () => {},
  },
});

const NOW = Date.now();
const planWindow = (used: number) => ({ available: true, usedPercent: used, remainingPercent: 100 - used, resetsAt: new Date(NOW + 50 * 3_600_000).toISOString() });
const account = { id: "claude", name: "ada@acme.example", driver: "claude", access: "subscription", instanceId: "claude", instanceIds: ["claude"] };
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const original = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
  if (url.includes("/api/plan-usage")) return json({ fetchedAt: new Date(NOW).toISOString(), providers: [{ ...account, plan: "max", ok: true, error: null, state: "windows", fiveHour: planWindow(31), weekly: planWindow(44) }] });
  if (url.includes("/auto-model")) return json({ auto: false, pick: null, chain: [], excluded: [], backups: [] });
  if (url.includes("/api/limit-resets")) return json({ checkedAt: NOW, engines: [] });
  if (url.includes("/api/")) return json({});
  return original(input, init);
};

const name = params.get("name");
const label = name === "long" ? "Qwen3 Coder 30B A3B Instruct MLX 8-bit (local, long context)" : name ?? "Claude Sonnet 5";
const bot = {
  id: "pepper", name: "Pepper", threadId: "t-1", title: "", description: "", color: "green", busy: false, unread: false, messages: [],
  modelSelection: { instanceId: "claude", model: "m" },
  tasks: [{ threadId: "t-1", title: "Work", createdAt: NOW, busy: false, unread: false,
    ...(params.get("usage") === "0" ? {} : { usage: { turns: 4, input: 100, output: 50, context: { tokens: Number(params.get("tokens") ?? 84_000), window: 200_000 } } }) }],
} as unknown as Bot;
const start: AppState = {
  ...initialState,
  connected: true,
  hydrated: true,
  selectedId: bot.id,
  bots: [bot],
  instances: [{ instanceId: "claude", driverKind: "claudeAgent", capabilities: {}, displayName: "Claude", snapshot: { state: "available" }, models: { options: [{ id: "m", label }] } } as unknown as InstanceInfo],
};
const reports = createPlanReports();
const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

function Gallery() {
  const [state, apply] = useReducer(reducer, start);
  const [width] = useState(Number(params.get("width") ?? "900"));
  const dispatch = useCallback((action: Action) => apply(action), []);
  const value = useMemo(() => ({ state, dispatch, ...commands }), [state, dispatch]);
  return (
    <BotEditorStore value={value}>
      <PlanReports.Provider value={reports}>
        <DesktopCapabilitiesProvider>
          <div className="flex h-screen flex-col justify-end bg-app pb-4 text-ink">
            <div data-one-row-frame="" className="mx-auto" style={{ width }}>
              <Composer bot={state.bots[0]!} />
            </div>
          </div>
        </DesktopCapabilitiesProvider>
      </PlanReports.Provider>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);
