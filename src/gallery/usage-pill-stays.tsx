/** Isolated gallery for headless captures of the plan's ring in the message
 * bar (#8292): the real rings, in a viewer's plan reports
 * (PlanReports), with a mocked server. The plan reads answer (the week at
 * 44%) until another conversation opens; from then on Claude limits the plan
 * read (HTTP 429), as the vendor often does. `step=first`: the bar as it
 * opens; `step=switch`: another conversation opened (the message box mounted
 * again, which reads the plan again). Invented names. No server. Not shipped
 * in the app.
 * ?skin=<id>&lang=<code>&step=first|switch */
import { StrictMode, useCallback, useEffect, useMemo, useReducer, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowUp, Mic, Plus } from "lucide-react";
import { COMPOSER_PILL } from "../components/Composer.tsx-parts/ComposerEditor";
import { ComposerMeterScope, ContextMeter, PlanMeter } from "../components/ComposerMeter";
import { SECONDARY_CIRCLE, SECONDARY_GLYPH } from "../components/ComposerControls";
import { loadLocale, t } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { createPlanReports, PlanReports } from "../state/plan-reports";
import { BotEditorStore, initialState, reducer, type Action, type Bot } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");
const step = params.get("step") ?? "first";

const NOW = Date.now();
const planWindow = (used: number | null) => ({ available: used !== null, usedPercent: used, remainingPercent: used === null ? null : 100 - used, resetsAt: used === null ? null : new Date(NOW + 50 * 3_600_000).toISOString() });
const account = { id: "claude", name: "ada@acme.example", driver: "claude", access: "subscription", instanceId: "claude", instanceIds: ["claude"] };
let reads = 0;
let limited = false;
const planReport = () => {
  reads += 1;
  const fetchedAt = new Date(NOW + reads * 1000).toISOString();
  return limited
    ? { fetchedAt, providers: [{ ...account, plan: null, ok: false, error: "rate limited", state: "error", failure: { kind: "http", status: 429 }, fiveHour: planWindow(null), weekly: planWindow(null) }] }
    : { fetchedAt, providers: [{ ...account, plan: "max", ok: true, error: null, state: "windows", fiveHour: planWindow(31), weekly: planWindow(44) }] };
};

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const original = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
  if (url.includes("/api/plan-usage")) return json(planReport());
  if (url.includes("/auto-model")) return json({ auto: false, pick: null, chain: [], excluded: [], backups: [] });
  if (url.includes("/api/limit-resets")) return json({ checkedAt: NOW, engines: [] });
  if (url.includes("/api/")) return json({});
  return original(input, init);
};

const bot = {
  id: "christopher", name: "Christopher", threadId: "t-1", busy: false, messages: [],
  modelSelection: { instanceId: "claude", model: "claude-opus-5-5" },
  tasks: [{ threadId: "t-1", usage: { turns: 4, input: 100, output: 50, context: { tokens: 84_000, window: 200_000 } } }],
} as unknown as Bot;
const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
const reports = createPlanReports();

function Bar() {
  return (
    <div data-tour="composer" className={COMPOSER_PILL}>
      <div className="flex items-center gap-1">
        <span className={SECONDARY_CIRCLE}><Plus size={SECONDARY_GLYPH} aria-hidden="true" /></span>
        <span className="min-w-0 flex-1 truncate px-1 py-1.5 text-ink-secondary">{t("composer.placeholder.bot", { name: bot.name })}</span>
        <div className="ml-auto flex items-center gap-2">
          <span className="whitespace-nowrap rounded-full px-2 text-[13px] text-ink-secondary">Claude Opus 5.5</span>
          <ComposerMeterScope bot={bot} threadId="t-1" places={{ context: true, plan: true, paired: false }}><ContextMeter /><PlanMeter /></ComposerMeterScope>
          <span className={SECONDARY_CIRCLE}><Mic size={SECONDARY_GLYPH} aria-hidden="true" /></span>
          <span className="flex size-7 items-center justify-center rounded-full bg-ink text-app"><ArrowUp size={16} aria-hidden="true" /></span>
        </div>
      </div>
    </div>
  );
}

function Gallery() {
  const [state, apply] = useReducer(reducer, { ...initialState, connected: true, hydrated: true });
  const dispatch = useCallback((action: Action) => apply(action), []);
  const value = useMemo(() => ({ state, dispatch, ...commands }), [state, dispatch]);
  // the conversation switch, once the first read answered: the box mounts
  // again and reads the plan, which Claude now limits
  const [conversation, setConversation] = useState(0);
  useEffect(() => {
    if (step !== "switch") return;
    const timer = setInterval(() => {
      if (reads < 1 || !document.querySelector('[data-composer-meter-half="usage"]')) return;
      clearInterval(timer);
      limited = true;
      setConversation(1);
    }, 300);
    return () => clearInterval(timer);
  }, []);
  return (
    <BotEditorStore value={value}>
      <PlanReports.Provider value={reports}>
        <div className="flex h-screen flex-col justify-end bg-app p-6 text-ink" data-gallery-step={conversation ? "switched" : "first"}>
          <Bar key={conversation} />
        </div>
      </PlanReports.Provider>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);
