/** Isolated gallery for M-20261216-012, lots L1b, L1d and L1e (the chosen
 * mockups E1 A and E2 A): the real BotSettingsDialog beside a plain
 * conversation that holds a real claude.ai chat card, with the side-panel
 * switch on (off for ?view=before).
 *   ?view=page     a page read in the panel (place "side")
 *   ?view=claude   a claude.ai artifact read live in the panel
 *   ?view=library  the Library with the bot's claude.ai artifacts on top
 *   ?view=failure  a claude.ai artifact that could not be read
 *   ?view=before   the switch off: the Library as today, the card's Open
 *                  goes to the browser
 * Synthetic data only, the server answered by a fetch stub; no claude.ai
 * request leaves. Not shipped in the app. ?skin=<id>&lang=<code>&width=<px> */
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";

import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { loadLocale, t } from "../lib/i18n";
import { BotEditorStore, initialState, type Bot } from "../state/store";
import { BotSettingsDialog } from "../components/BotSettingsDialog";
import { ClaudeArtifactCard } from "../components/ClaudeArtifactCard";
import { openPagePanel, openSideArtifact, registerSideHost } from "../lib/open-page";
import "../styles.css";

Object.assign(globalThis, { __APP_VERSION__: "0.8.98", __BASE_VERSION__: "0.26.0" });

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
const lang = params.get("lang") ?? "en";
await loadLocale(lang);
const fr = lang === "fr";
const width = Number(params.get("width") ?? 1280);
const view = params.get("view") ?? "page";
try { localStorage.setItem("sagax.sidePanelLibrary.v1", view === "before" ? "off" : "on"); } catch { /* no storage */ }

const NOW = Date.now();
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const bot = {
  id: "osprey", threadId: "t-osprey", name: "Scout", title: fr ? "Recherche" : "Research",
  description: "", notifications: true, color: "green", unread: false,
  messages: [], tasks: [], computer: "local", modelSelection: { instanceId: "x", model: "x" },
} as unknown as Bot;

const page = {
  id: "pageAAAA1111", botId: bot.id, threadId: bot.threadId,
  title: fr ? "Rapport mensuel synthétique" : "Synthetic monthly report",
  status: "published", access: "private", expiresAt: null, currentVersion: 1,
  createdAt: NOW - 3_600_000, updatedAt: NOW - 3_600_000, expired: false, pinned: false,
  versions: [{ n: 1, previewPath: "/pages/preview/gallerypage1/1", state: "published", createdAt: NOW - 3_600_000 }],
};

const PLAN = "https://claude.ai/artifact/QuarterPlan001";
const NOTES = "https://claude.ai/artifact/AtlasNotes0002";
const planTitle = fr ? "Plan du trimestre" : "Quarter plan";
const planSummary = fr ? "Trois objectifs pour le trimestre, avec un responsable et une date pour chacun." : "Three goals for the quarter, each with an owner and a date.";
// a page as claude.ai serves it: its own document and styles
const goal = (n: number, name: string, owner: string, date: string, done: number) => `<div class="goal"><div class="row"><b>${n}. ${name}</b><span>${owner} · ${date}</span></div><div class="bar"><i style="width:${done}%"></i></div></div>`;
const PLAN_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>${planTitle}</title><style>
body{font:14px/1.55 system-ui,sans-serif;margin:0;padding:28px 28px 40px;background:#fbfaf7;color:#1f1e1c}
h1{font-size:22px;margin:0 0 4px}p.lead{margin:0 0 22px;color:#6b6860}
.goal{background:#fff;border:1px solid #e7e3da;border-radius:12px;padding:14px 16px;margin:0 0 12px}
.row{display:flex;justify-content:space-between;gap:12px}.row span{color:#6b6860;font-size:12.5px;white-space:nowrap}
.bar{height:8px;border-radius:99px;background:#efebe3;margin-top:10px;overflow:hidden}.bar i{display:block;height:100%;background:#c96442;border-radius:99px}
</style></head><body><h1>${planTitle}</h1><p class="lead">${planSummary}</p>
${goal(1, fr ? "Lancer Nimbus" : "Launch Nimbus", "Ada", fr ? "15 janv." : "Jan 15", 70)}
${goal(2, fr ? "Migrer Atlas" : "Migrate Atlas", "Alex", fr ? "28 févr." : "Feb 28", 40)}
${goal(3, fr ? "Former l'équipe" : "Train the team", "Ada", fr ? "31 mars" : "Mar 31", 15)}
</body></html>`;
const THREADS = [
  { id: "c1", status: "open", author: "Alex", createdAt: ago(40), text: fr ? "Une date pour le deuxième objectif?" : "A date for the second goal?", replies: [] },
  { id: "c2", status: "open", author: "Ada", createdAt: ago(8), text: fr ? "Ajouter le tableau de suivi." : "Add the tracking table.", replies: [] },
];

const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
const originalFetch = window.fetch.bind(window);
window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const raw = String(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const url = new URL(raw, location.origin);
  if (url.pathname === "/api/claude-artifacts/page") {
    return view === "failure" ? json({ error: "claude_unavailable" }, 502) : json({ url: PLAN, title: planTitle, owned: true, html: PLAN_HTML });
  }
  if (url.pathname === "/api/claude-artifacts/summary") return json({ url: PLAN, title: planTitle, owned: true, updatedAt: ago(12), summary: planSummary });
  if (url.pathname === "/api/claude-artifacts/comments") return json({ threads: THREADS });
  if (url.pathname === "/api/claude-artifacts/tracked") {
    return json({ artifacts: [{ url: PLAN, title: planTitle, seenAt: ago(12) }, { url: NOTES, title: fr ? "Notes d'Atlas" : "Atlas notes", seenAt: ago(60 * 26) }] });
  }
  if (url.pathname === `/api/pages/${page.id}/versions/1`) return json({ version: { previewPath: page.versions[0]!.previewPath } });
  if (url.pathname === `/api/pages/${page.id}`) return json({ page });
  if (url.pathname === "/api/pages") return json({ catalog: true, pages: [page] });
  if (/\/task-list/.test(raw)) return json({ tasks: [] });
  if (/\/activity/.test(raw)) return json({ items: [], subagents: [], launchedAgents: [] });
  if (/\/files/.test(raw)) return json({ files: [] });
  if (/\/overview/.test(raw)) return json({ setup: [], files: [] });
  if (raw.includes("/api/artifacts")) return json({ artifacts: [] });
  if (raw.startsWith("/api/")) return json({}, 404);
  return originalFetch(input, init);
}) as typeof fetch;
(window as unknown as { EventSource: unknown }).EventSource = class { close() {} addEventListener() {} removeEventListener() {} onmessage = null; onerror = null; onopen = null; readyState = 0; };

const bubble = (mine: boolean, text: string) => (
  <div className={mine ? "ml-auto max-w-[70%] rounded-2xl bg-accent px-4 py-2 text-[13px] text-white" : "max-w-[78%] rounded-2xl bg-raised px-4 py-2 text-[13px]"}>{text}</div>
);

function Gallery() {
  useEffect(() => {
    // the conversation on screen is this bot's: its panel can read
    const host = registerSideHost(bot.id);
    if (view === "page") openPagePanel({ pageId: page.id, botId: bot.id, threadId: bot.threadId, title: page.title, place: "side" });
    if (view === "claude" || view === "failure") openSideArtifact({ url: PLAN, title: planTitle, botId: bot.id, threadId: bot.threadId });
    return host;
  }, []);
  const store = {
    state: { ...initialState, bots: [bot], groups: [], selectedId: bot.id, settingsOpen: true, config: null,
      botPanelTab: view === "before" ? { botId: bot.id, tab: "library" } : null,
      instances: [{ instanceId: "x", displayName: "Fixture", engineId: "fixture", models: { options: [{ id: "x", label: "Fixture" }] }, snapshot: { authenticated: true, installed: true } }] },
    dispatch: () => {},
    flushBotPatches: () => Promise.resolve(bot),
  } as never;
  const claudeChat = view !== "page";
  return (
    <BotEditorStore value={store}>
      <div data-gallery-sample="" className="relative flex h-[860px] bg-app text-ink" style={{ width }}>
        <div data-gallery-conversation="" className="flex min-w-0 flex-1 flex-col gap-3 bg-panel p-6">
          {claudeChat ? <>
            {bubble(true, fr ? "Montre-moi le plan du trimestre." : "Show me the quarter plan.")}
            <div className="max-w-[460px]"><ClaudeArtifactCard url={PLAN} title={planTitle} copyConversation={{ botId: bot.id, threadId: bot.threadId }} /></div>
          </> : <>
            {bubble(true, fr ? "Prépare le rapport du mois en page." : "Prepare the monthly report as a page.")}
            {bubble(false, fr ? "La page est ouverte dans le panneau. Tu peux continuer à écrire pendant que tu la lis." : "The page is open in the panel. You can keep writing while you read it.")}
          </>}
          <div className="mt-auto rounded-2xl border border-hairline/50 bg-raised px-4 py-2.5 text-[13px] text-ink-tertiary">
            {t("quickBar.message", { name: bot.name })}
          </div>
        </div>
        <BotSettingsDialog bot={bot} />
      </div>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);
