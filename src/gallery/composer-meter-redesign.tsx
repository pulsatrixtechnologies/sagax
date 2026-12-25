/** The message bar's context and plan rings (#10385, M-20261223-082) in the
 * real window (AppSidebar, LayoutFrame, ChatView and its Composer) on an
 * invented store, in every layout and state. With no `frame=1`, a small bench
 * drives the same page in a frame. No server. Not shipped in the app.
 *
 * ?frame=1&layout=claude|grok|dots|sagax&scheme=dark|light&lang=fr|en
 * &state=low|mid|warn|high|full|near|back|held|new|none|multi|relay|unread|reading|failed
 * &open=context|usage&customize=1
 * &place=inBar|above|below&switch=on|off&hide=<bar item> (framed pages only) */
import { useEffect, useMemo, useReducer, useState } from "react";
import { createRoot } from "react-dom/client";

import { AppSidebar } from "../components/AppSidebar";
import { ChatView } from "../components/ChatView";
import { UiCustomizeChrome, UiCustomizeContextMenu, UiCustomizeProvider, useUiCustomize } from "../components/ui-customize";
import { PillSelect } from "../components/SettingsPrimitives";
import { LayoutFrame } from "../App.tsx-parts/LayoutFrame";
import { defaultUiLayout, setUiLayout } from "../lib/ui-layout/preference";
import { usagePillInBar, usagePillPlacement } from "../lib/usage-pill-preferences";
import { writeUsageFavorite } from "../lib/usage-favorite";
import { installAccessibility } from "../lib/accessibility-preferences";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUT_KEY, interfaceLayoutChoice, type InterfaceLayoutId } from "../lib/interface-layout";
import { loadLocale } from "../lib/i18n";
import { applySkin, type SkinId } from "../lib/skins";
import { createPlanReports, PlanReports } from "../state/plan-reports";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type Message } from "../state/store";
import { useStoreSelector } from "../state/store-selector";
import { compactedAtOf, connectorsOf, limitsOf, NOW, servesOf, STATES, taskUsage, usageReport, type MeterState } from "./composer-meter-redesign-facts";
import "../styles.css";

const params = new URLSearchParams(location.search);
const pick = <T extends string>(name: string, options: readonly T[], fallback: T): T => {
  const value = params.get(name) as T | null;
  return value && options.includes(value) ? value : fallback;
};
const layout = pick<InterfaceLayoutId>("layout", INTERFACE_LAYOUT_IDS, "claude");
const scheme = pick("scheme", ["dark", "light"] as const, "dark");
const lang = pick("lang", ["fr", "en"] as const, "fr");
const state = pick<MeterState>("state", STATES, "mid");
const fr = lang === "fr";
const framed = params.get("frame") === "1";
const SKIN: Record<InterfaceLayoutId, string> = { claude: "claude", grok: "reference", dots: "dots", sagax: "sagax" };

installAccessibility();
applySkin(`${SKIN[framed ? layout : "sagax"]}-${scheme}` as SkinId);

if (framed) {
  try { localStorage.setItem(INTERFACE_LAYOUT_KEY, layout); } catch { /* private window */ }
  interfaceLayoutChoice.set(layout);
  // every page starts from the layout's own bar; Save in the Customize mode holds until the page is left
  const bar = defaultUiLayout().zones.composerBar;
  const hidden = params.get("hide");
  setUiLayout({ ...defaultUiLayout(), zones: { ...defaultUiLayout().zones, composerBar: hidden ? { ...bar, hidden: [...bar.hidden, hidden] } : bar } });
  // the plan's saved place and its limits switch, as Settings > Appearance writes them (#10518)
  const place = params.get("place");
  if (place === "above" || place === "below") usagePillPlacement.set(place);
  if (params.get("switch") === "off") usagePillInBar.set("off");
  writeUsageFavorite("claude");
}

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const original = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.includes("/api/plan-usage")) {
    if (state === "reading") return new Promise<Response>(() => {});
    if (state === "failed" && !url.includes("refresh=1")) return new Response("{}", { status: 500 });
    return json(usageReport(state));
  }
  if (url.includes("/auto-model")) return json({ auto: false, pick: null, chain: [], excluded: [], backups: [], serves: servesOf(state) });
  if (url.includes("/api/limit-resets")) return json({ checkedAt: NOW, engines: limitsOf(state) });
  if (url.includes("/api/me/desktop-bridge")) return json({ offered: false });
  if (url.includes("/api/config")) return json({ profile: { name: "Ada Example" } });
  if (url.includes("/api/")) return json({});
  return original(input, init);
};
class SilentEventSource {
  onmessage = null; onerror = null; onopen = null; readyState = 0;
  constructor(readonly url: string) {}
  addEventListener() {}
  removeEventListener() {}
  close() {}
}
(window as unknown as { EventSource: unknown }).EventSource = SilentEventSource;

const at = NOW - 40 * 60_000;
const line = (id: string, role: Message["role"], text: string, minute: number, parentId?: string): Message =>
  ({ id, role, kind: "text", text, at: at + minute * 60_000, parentId }) as Message;
const words = fr ? [
  ["Prépare le bilan des billets de la semaine.", "C'est prêt. Douze billets fermés, trois en attente d'une pièce, aucun en retard."],
  ["Lesquels attendent une pièce ?", "L'imprimante de la réception, le portable de l'atelier et le lecteur de cartes de l'entrepôt. Les trois pièces arrivent jeudi."],
  ["Parfait. Écris un court message pour l'équipe.", "Voici une version courte :\n\n« Bonne semaine, l'équipe : douze billets fermés et rien en retard. Trois pièces arrivent jeudi, je planifie les installations vendredi matin. »"],
] : [
  ["Prepare the review of this week's tickets.", "It's ready. Twelve tickets closed, three waiting for a part, none late."],
  ["Which ones are waiting for a part?", "The front desk printer, the workshop laptop and the warehouse card reader. All three parts arrive on Thursday."],
  ["Great. Write a short message for the team.", "Here is a short version:\n\n\"Good week, team: twelve tickets closed and nothing late. Three parts arrive on Thursday, I'll plan the installs for Friday morning.\""],
];
const compactedAt = compactedAtOf(state);
const receipt = compactedAt === null ? [] : [{ id: "c0", role: "bot", kind: "compaction", at: compactedAt, compaction: { summary: fr ? "La semaine passée, en bref." : "Last week, in short.", firstKeptId: "u0", foldedThroughId: "c0", tokensBefore: 164_000, by: "person" } } as unknown as Message];
const conversation = [...receipt, ...words.flatMap(([ask, answer], i) => [
  line(`u${i}`, "user", ask!, i * 5, i ? `b${i - 1}` : receipt[0]?.id), line(`b${i}`, "bot", answer!, i * 5 + 1, `u${i}`),
])];
const makeBot = (id: string, name: string, title: string, extra: Partial<Bot>, last: Message[]): Bot => ({
  id, threadId: `t-${id}`, name, title, description: "", notifications: true, color: "green", unread: false,
  modelSelection: { instanceId: "claude", model: "m" }, messages: last, activeLeafId: last.at(-1)?.id,
  tasks: [{ threadId: `t-${id}`, title: fr ? "Bilan de la semaine" : "Weekly review", createdAt: at, updatedAt: NOW, ...(id === "atlas" ? { usage: taskUsage(state), connectors: connectorsOf(state) } : {}) }],
  ...extra,
} as unknown as Bot);
const start = {
  ...initialState, connected: true, hydrated: true, selectedId: "atlas",
  config: { profile: { name: "Ada Example" } } as AppState["config"],
  bots: [
    makeBot("nova", "Nova", fr ? "Chef de cabinet" : "Chief of staff", { chiefOfStaff: true, pinned: true, mascotBody: "squircle" }, [line("m-nova", "bot", fr ? "Je coordonne la semaine." : "Coordinating the week.", 4)]),
    makeBot("atlas", "Atlas", fr ? "Centre de services" : "Service desk", { color: "blue", mascotBody: "circle", section: "My team" }, conversation),
    makeBot("iris", "Iris", "Dev Ops", { color: "orange", mascotBody: "drop", section: "My team" }, [line("m-iris", "bot", fr ? "Mémoire nettoyée." : "Memory tidied up.", 30)]),
    makeBot("milo", "Milo", fr ? "Vérification" : "Review", { color: "teal", mascotBody: "blob", section: "My team" }, [line("m-milo", "bot", fr ? "Je vérifie la règle." : "Checking the rule.", 35)]),
  ],
  sections: ["My team"],
  instances: [{ instanceId: "claude", driverKind: "claudeAgent", capabilities: {}, displayName: "Claude", snapshot: { state: "available" }, models: { options: [{ id: "m", label: "Opus 5.6" }] } }],
} as unknown as AppState;

/** `open`: presses the ring once it is drawn. */
function OpenRing() {
  useEffect(() => {
    const name = params.get("open");
    if (!name) return;
    const timer = setInterval(() => {
      const ring = document.querySelector<HTMLElement>(`[data-composer-meter-half="${name}"]`);
      if (!ring) return;
      clearInterval(timer);
      setTimeout(() => ring.click(), 400);
    }, 100);
    return () => clearInterval(timer);
  }, []);
  return null;
}

function CustomizeBegin() {
  const ui = useUiCustomize();
  useEffect(() => { if (params.get("customize") === "1" && !ui.active) ui.begin(); }, []);
  return null;
}

const safeReducer = (current: AppState, action: Action): AppState => { try { return reducer(current, action); } catch { return current; } };
const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
const reports = createPlanReports();

function Shell() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const selected = useStoreSelector((current) => current.bots.find((entry) => entry.id === current.selectedId));
  return (
    <div className="flex h-full flex-col">
      <div className="app-shell-row relative flex min-h-0 flex-1" data-layout-left={layout === "claude" ? "places" : layout === "dots" ? "rail" : "bots"}>
        <AppSidebar drawerOpen={drawerOpen} onDrawerOpenChange={setDrawerOpen} composeOpen={false} onCompose={() => {}} />
        <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col" data-sidebar-follower="">
          <LayoutFrame>{selected ? <ChatView bot={selected} /> : null}</LayoutFrame>
        </div>
      </div>
    </div>
  );
}

function Scene() {
  const [current, dispatch] = useReducer(safeReducer, start);
  const value = useMemo(() => ({ state: current, dispatch, ...commands }), [current]);
  return (
    <BotEditorStore value={value as never}>
      <PlanReports.Provider value={reports}>
        <Shell />
        <OpenRing />
        <UiCustomizeChrome />
      </PlanReports.Provider>
    </BotEditorStore>
  );
}

// ---------------------------------------------------------------- the bench around it

const B = fr ? {
  title: "Contexte et forfait dans la barre de message", layout: "Disposition", scheme: "Thème", lang: "Langue", state: "État", width: "Largeur",
  about: "Disposition Claude : les deux anneaux de l’app Claude. Ailleurs : un seul anneau, un seul panneau, et des mots seulement à partir de 75\u00a0%.",
  states: { low: "Contexte à 16 %", mid: "Contexte à 58 %", warn: "Contexte à 78 %", high: "Contexte à 92 %", full: "Contexte à 100 %", near: "Forfait à 91 %", back: "Forfait à 100 %, avec retour", held: "Refusé par le fournisseur", new: "Pas encore mesuré", none: "Sans donnée", multi: "Plusieurs comptes", relay: "Compte à sa limite, un autre prend le relais", unread: "Comptes sans chiffres", reading: "Lecture en cours", failed: "Lecture en échec" },
  schemes: { dark: "Sombre", light: "Clair" }, customize: "Personnaliser", hint: "Survole un anneau de la barre de message, puis clique dessus.",
} : {
  title: "Context and plan in the message bar", layout: "Layout", scheme: "Theme", lang: "Language", state: "State", width: "Width",
  about: "Claude's layout: the Claude app's two rings. Elsewhere: one ring, one panel, and words only from 75%.",
  states: { low: "Context at 16%", mid: "Context at 58%", warn: "Context at 78%", high: "Context at 92%", full: "Context at 100%", near: "Plan at 91%", back: "Plan at 100%, with return", held: "Refused by the provider", new: "Not measured yet", none: "No data", multi: "Several accounts", relay: "Account at its limit, another takes over", unread: "Accounts with no figure", reading: "Being read", failed: "Read failed" },
  schemes: { dark: "Dark", light: "Light" }, customize: "Customize", hint: "Hover a ring in the message bar, then click it.",
};
const LAYOUT_NAMES: Record<InterfaceLayoutId, string> = { claude: "Claude", grok: "Grok Bot", dots: "Dots", sagax: "Sagax" };

function Bench() {
  const [query, setQuery] = useState<Record<string, string>>({ layout, scheme, lang, state, width: params.get("width") ?? "900", customize: params.get("customize") ?? "0" });
  const set = (key: string) => (next: string) => {
    const after = { ...query, [key]: next };
    setQuery(after);
    const search = `?${new URLSearchParams(after)}`;
    if (key === "lang" || key === "scheme") location.search = search;
    else { try { history.replaceState(null, "", search); } catch { /* a local file */ } }
  };
  const src = `?${new URLSearchParams({ ...query, frame: "1" })}`;
  const field = (key: string, label: string, options: Array<{ value: string; label: string }>) => (
    <label key={key} className="flex items-center gap-2 text-[13px] text-ink-secondary">{label}
      <PillSelect ariaLabel={label} value={query[key]!} onChange={set(key)} options={options} />
    </label>
  );
  const list = (names: Record<string, string>) => Object.entries(names).map(([value, label]) => ({ value, label }));
  return (
    <div className="flex h-screen flex-col bg-app text-ink">
      <header className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-hairline/50 px-5 py-3">
        <div className="flex w-full flex-wrap items-center gap-x-5 gap-y-2">
          <h1 className="text-[15px] font-semibold">{B.title}</h1>
          <p className="min-w-0 flex-1 basis-[24rem] text-[13px] leading-[18px] text-ink-secondary">{B.about}</p>
        </div>
        {field("layout", B.layout, list(LAYOUT_NAMES))}
        {field("state", B.state, list(B.states))}
        {field("width", B.width, ["390", "620", "900", "1440"].map((value) => ({ value, label: `${value} px` })))}
        {field("scheme", B.scheme, list(B.schemes))}
        {field("lang", B.lang, [{ value: "fr", label: "Français" }, { value: "en", label: "English" }])}
        <label className="flex items-center gap-2 text-[13px] text-ink-secondary"><input type="checkbox" checked={query.customize === "1"} onChange={(event) => set("customize")(event.target.checked ? "1" : "0")} />{B.customize}</label>
        <p className="w-full text-[12px] text-ink-secondary">{B.hint}</p>
      </header>
      <div className="min-h-0 flex-1 overflow-auto bg-panel p-5">
        <iframe key={src} title={B.title} src={src} className="mx-auto block h-full min-h-[640px] rounded-xl border border-hairline/60 bg-app" style={{ width: Number(query.width) }} />
      </div>
    </div>
  );
}

// no top-level await: the page is also built as one inline script
void loadLocale(lang).then(() => createRoot(document.getElementById("root")!).render(framed
  ? <UiCustomizeProvider><UiCustomizeContextMenu /><CustomizeBegin /><Scene /></UiCustomizeProvider>
  : <Bench />));
