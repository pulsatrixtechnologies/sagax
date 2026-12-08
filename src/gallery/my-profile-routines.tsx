/** Isolated gallery of Routines inside My profile (#6181, lot L7): the List and the Run logs in the profile's frame,
 * on the real store reducer (so the tabs, the menus and a run's row work), for headless captures beside the approved
 * mock-up (version 12). Fictional bots, routines and runs; a mocked fetch answers the page's reads so nothing
 * connects. Not shipped in the app. Captured by scripts/capture/my-profile.mjs.
 * ?view=routines|routines-logs &empty=1 (no routine, no run) &group=next|bot|folder|none &menu=more|new (opens that
 * menu) &run=<id> (that run open in place, with the gallery's steps; x-brief has a long report, whole only through
 * the single-run read, as in the app) &org=1 (an organization: whose routines, owner,
 * team) &wake=1 (the desktop's keep-awake switch) &limit=1 (an engine near its limit: Move to after reset)
 * &skin=<id> &lang=<code>
 * L9 captures use view=routine-detail|routines-webhooks. */
import { StrictMode, useCallback, useEffect, useMemo, useReducer } from "react";
import { createRoot } from "react-dom/client";

import { BotSettingsDialog } from "../components/BotSettingsDialog";
import { ConfirmProvider } from "../components/ConfirmProvider";
import { MyProfileHost } from "../components/my-profile/MyProfileHost";
import { activeLocale, loadLocale } from "../lib/i18n";
import { ROUTINE_GROUP_BY_KEY } from "../lib/routine-grouping";
import { isProfileViewName } from "../lib/profile-views";
import type { Routine, RoutineRun } from "../lib/routines";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");
const fr = activeLocale().startsWith("fr");
const empty = params.get("empty") === "1";
const org = params.get("org") === "1";
const group = params.get("group");
try {
  localStorage.setItem("sagax.interfaceMode.v1", "advanced");
  localStorage.setItem(ROUTINE_GROUP_BY_KEY, JSON.stringify(group && group !== "next" ? { pr_viewer: group } : {}));
} catch { /* a blocked storage: the defaults */ }

// &wake=1: the desktop shell's wake bridge, so the "⋯" menu shows its keep-awake switch as the app does
if (params.get("wake") === "1") {
  let keepAwake = true;
  const wake = () => ({ keepAwake, onBattery: false, hold: false });
  (window as unknown as { ogb?: Record<string, unknown> }).ogb = { ...(window as unknown as { ogb?: Record<string, unknown> }).ogb, routines: { wakeState: async () => wake(), keepAwake: async (next: boolean) => { keepAwake = next; return wake(); } } };
}

const NOW = params.has("profile") ? new Date("2026-12-02T16:00:00Z").getTime() : Date.now();
const calendar = params.get("view") === "routines-calendar";
const H = 3_600_000;
const at = (hour: number, minute = 0, dayOffset = 0) => { const date = new Date(NOW); date.setHours(hour, minute, 0, 0); return date.getTime() + dayOffset * 24 * H; };
const bot = (id: string, name: string, color: string, extra: Partial<Bot> = {}): Bot => ({
  id, threadId: `${id}-thread`, name, title: "", description: "", color, notifications: true, unread: false, busy: false, messages: [],
  modelSelection: { instanceId: "nimbus-engine", model: "model" }, ...extra,
} as unknown as Bot);
const bots = [bot("ada", "Ada", "blue", { pinned: true }), bot("nimbus", "Nimbus", "green"), bot("orion", "Orion", "purple")];
const base = { prompt: fr ? "Résume." : "Summarize.", target: "bot", runOn: "maus", durationMinutes: 30, createdAt: 1, updatedAt: 1, canRun: true, canEdit: true };
const daily = (time: string, weekdays = [1, 2, 3, 4, 5]) => ({ type: "daily", time, weekdays });
const W = fr
  ? { brief: "Briefing du matin", midday: "Vérification de midi", backup: "Rapport de sauvegarde hebdo", digest: "Veille de recherche", triage: "[Dev] Tri des nouveaux billets", standup: "Point d'équipe", reports: "Rapports", clients: "Clients",
      failed: "Le dossier de sauvegarde n'a pas pu être lu : permission refusée sur le partage. Rien n'a été publié.", done: "Briefing publié : 3 points à retenir.", away: "tu étais absent", read: "Lecture du dossier de sauvegarde", list: "Liste des fichiers du partage" }
  : { brief: "Morning brief", midday: "Midday check", backup: "Weekly backup report", digest: "Research digest", triage: "[Dev] Triage new issues", standup: "Team stand-up", reports: "Reports", clients: "Clients",
      failed: "The backup folder could not be read: permission denied on the share. Nothing was posted.", done: "Brief posted: 3 things to keep in mind.", away: "you were away", read: "Read the backup folder", list: "List the files of the share" };
// A long report: the run's record keeps its first 2,000 characters, as the server does, and the single-run read
// answers the whole of it, which ends on a table.
const REPORT_LINES = fr ? [
  "## À retenir", "- La revue du contrat Acme est due jeudi : il manque encore l'annexe sur les délais de livraison et la signature du service juridique.", "- Deux billets marqués urgents attendent une réponse depuis hier soir ; le premier bloque la mise en production prévue mercredi matin.", "- La sauvegarde hebdomadaire a échoué une fois cette semaine ; la reprise de la nuit dernière s'est terminée sans erreur.",
  "## Agenda du jour", "- 9 h 30 : point d'équipe, quinze minutes. À l'ordre du jour : le calendrier de la version, la démo de vendredi et la relève de la fin de semaine.", "- 11 h : appel avec le fournisseur d'hébergement au sujet de la facture de novembre, plus élevée que prévu d'environ douze pour cent.", "- 14 h : atelier sur le nouveau tableau de bord ; prévoir les captures de l'ancien pour comparer les deux côte à côte.", "- 16 h : fenêtre libre gardée pour la relecture de la proposition, à remettre avant la fin de la journée.",
  "## Courriels", "- Sept nouveaux messages depuis hier 17 h, dont trois demandent une réponse : la question sur le renouvellement, la demande d'accès au dépôt et le rappel de la formation.", "- Le fil sur la migration de la base de données compte douze réponses ; la décision retenue est de reporter d'une semaine pour finir les essais de charge.", "- Une invitation à la conférence de février attend une réponse avant vendredi ; le tarif réduit prend fin le même jour.",
  "## Billets", "- Quatre billets ouverts cette nuit, tous triés. Un seul demande une action aujourd'hui : l'export en CSV qui coupe les accents dans les noms de colonnes.", "- Le correctif du délai d'attente des webhooks est fusionné ; il part dans la prochaine version, avec sa note.", "- Trois billets fermés hier après vérification avec leurs auteurs, sans suivi à faire.",
  "## Suivi", "- Relancer le service juridique avant midi pour l'annexe du contrat.", "- Confirmer la démo de vendredi avec les deux personnes qui présentent.", "- Vérifier demain matin que la sauvegarde de cette nuit s'est bien terminée.",
  "## En chiffres", "| Sujet | Hier | Aujourd'hui |", "| --- | --- | --- |", "| Courriels à traiter | 5 | 3 |", "| Billets ouverts | 9 | 6 |", "| Réunions | 2 | 3 |",
] : [
  "## Keep in mind", "- The Acme contract review is due Thursday: the appendix on delivery times and the sign-off of the legal team are still missing from the file.", "- Two tickets marked urgent have waited for an answer since last night; the first one blocks the release planned for Wednesday morning.", "- The weekly backup failed once this week; last night's retry finished with no error and the report is in the shared folder.",
  "## Today's agenda", "- 9:30 AM: team stand-up, fifteen minutes. On the list: the release calendar, Friday's demo and who covers the weekend rotation.", "- 11:00 AM: call with the hosting provider about the November invoice, which came in about twelve percent higher than planned.", "- 2:00 PM: workshop on the new dashboard; bring the captures of the old one so the two can be compared side by side.", "- 4:00 PM: a free slot kept for proofreading the proposal, which has to be handed in before the end of the day.",
  "## Mail", "- Seven new messages since 5 PM yesterday, three of which ask for an answer: the renewal question, the request for access to the repository and the training reminder.", "- The thread about the database migration now has twelve replies; the decision is to push it back one week so the load tests can finish first.", "- An invitation to the February conference is waiting for an answer before Friday; the early price ends on the same day.",
  "## Tickets", "- Four tickets opened overnight, all triaged. Only one needs something today: the CSV export that drops the accents in the column names.", "- The fix for the webhook timeout is merged; it ships in the next version, with its release note already written.", "- Three tickets were closed yesterday after checking with the people who opened them, and none of them needs a follow-up.",
  "## Follow-ups", "- Nudge the legal team before noon about the appendix of the contract.", "- Confirm Friday's demo with the two people who are presenting it.", "- Check tomorrow morning that tonight's backup finished as it should.",
  "## In numbers", "| Topic | Yesterday | Today |", "| --- | --- | --- |", "| Mail to answer | 5 | 3 |", "| Open tickets | 9 | 6 |", "| Meetings | 2 | 3 |",
];
const REPORT = REPORT_LINES.map((line, index) => (line.startsWith("## ") && index > 0 ? `\n${line}\n` : line)).join("\n");
const routines = (empty ? [] : [
  { ...base, id: "r1", botId: "ada", name: W.brief, folder: W.reports, enabled: true, ...(params.get("profile") === "1" ? { weekRuns: { ok: 3, total: 3 } } : {}), schedule: daily("08:00"), nextRunAt: at(8, 0, 1) },
  { ...base, id: "r2", botId: "ada", name: W.midday, enabled: true, schedule: daily("12:00"), nextRunAt: calendar ? NOW + 30 * 60_000 : at(12, 0, 1) },
  { ...base, id: "r3", botId: "nimbus", name: W.backup, folder: W.reports, enabled: true, schedule: daily("09:00", [1]), nextRunAt: at(9, 0, ((8 - new Date(NOW).getDay()) % 7) || 7) },
  { ...base, id: "r4", botId: "orion", name: W.digest, enabled: false, schedule: daily("16:00", [5]), ...(params.get("away") === "1" ? { awaySkips: { count: 1, firstAt: NOW - 20 * H, lastAt: NOW - 20 * H, reportedAt: NOW - H } } : {}) },
  { ...base, id: "r5", botId: "orion", name: W.triage, enabled: true, schedule: { type: "event", source: "github", events: ["issue.opened"], filters: { repo: ["acme/api"] } }, nextRunAt: null },
]) as unknown as Routine[];
const names = Object.fromEntries(routines.map((routine) => [routine.id, routine]));
const run = (id: string, routineId: string, status: RoutineRun["status"], when: number, extra: Partial<RoutineRun> = {}): RoutineRun => ({
  id, routineId, routineName: names[routineId]!.name, target: "bot", botId: names[routineId]!.botId!, runOn: "maus",
  scheduledFor: when, createdAt: when, startedAt: when, finishedAt: when + (1 + (id.length % 3)) * 60_000, status, manual: false,
  ...(status === "failed" ? { error: W.failed } : status === "missed" ? { attention: W.away } : { output: W.done, cost: 0.02 }), ...extra,
} as RoutineRun);
const days = (routineId: string, hour: number, results: RoutineRun["status"][], step = 1): RoutineRun[] => results.map((status, index) => run(`${routineId}-d${index + 1}`, routineId, status, at(hour, 0, -(index + 1) * step)));
const runs: RoutineRun[] = empty ? [] : [
  run("x-backup", "r3", "failed", at(9, 2), { cost: 0.04, threadId: "run-thread" }),
  run("x-midday", "r2", "running", NOW - 4 * 60_000, { finishedAt: undefined, output: undefined, cost: undefined }),
  run("x-brief", "r1", "completed", at(8), { output: REPORT.slice(0, 2_000) }),
  ...days("r1", 8, ["completed", "completed", "completed", "failed", "completed", "completed"]),
  ...days("r2", 12, ["completed", "completed", "completed", "completed", "completed", "completed"]),
  ...days("r3", 9, ["completed", "completed"], 7),
  run("x-digest", "r4", "missed", at(16, 0, -1)),
];

const start: AppState = {
  ...initialState,
  connected: true,
  hydrated: true,
  bots,
  routines,
  routineRuns: runs,
  webhooks: empty ? [] : [{
    id: "w1", endpointId: "demo-hook", name: fr ? "Nouveau billet de soutien" : "New support ticket", botId: "nimbus", enabled: true,
    prompt: fr ? "Résume le billet." : "Summarize the ticket.", runOn: "maus", deliveryCount: 12,
    lastReceivedAt: NOW - 2 * H, tokenLast4: "4f2a", createdAt: NOW - 24 * H, updatedAt: NOW,
  }] as AppState["webhooks"],
  webhookIngress: { available: true, baseUrl: "https://hooks.example.com" },
  webhookAttempts: empty ? [] : [
    { id: "delivery-1", webhookId: "w1", receivedAt: NOW - 2 * H, outcome: "accepted", statusCode: 200, eventName: "ticket.created", preview: '{"title":"Printer offline"}' },
    { id: "delivery-2", webhookId: "w1", receivedAt: NOW - 4 * H, outcome: "accepted", statusCode: 200, eventName: "ticket.created", preview: '{"title":"Password reset"}' },
  ],
  routineFolders: { ada: [W.reports, W.clients], nimbus: [W.reports] },
  routinesLoadState: "ready",
  config: {
    ...initialState.config,
    features: { skillAuthoring: true },
    profile: { name: "Sam Rivera", email: "sam@example.com" },
    viewer: { principalId: "pr_viewer", name: "Sam Rivera", ...(org ? { profileManagedBy: "perspicax", role: "admin" } : {}) },
  } as unknown as AppState["config"],
};

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const realFetch = window.fetch.bind(window);
const calls = empty ? [] : [{ id: "c1", name: W.standup, description: "", botIds: ["ada", "nimbus"], schedule: { type: "daily", time: "10:00", weekdays: [2] }, durationMinutes: 30, attachments: [], nextRunAt: NOW + 30 * H, createdAt: 1, updatedAt: 1 }];
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.includes("/api/calendar-calls")) return json({ calls });
  if (url.includes("/api/limit-resets")) {
    return json({ checkedAt: NOW, engines: params.get("limit") === "1" ? [{ engine: "nimbus-engine", name: "Nimbus Engine", driver: "codex", window: "5-hour", usedPercent: 94, resetsAt: calendar ? NOW + H : NOW + 30 * H, blocked: false }] : [] });
  }
  // A run's activity entry: its steps and the files it touched.
  if (url.includes("/activity/item")) {
    return json({ item: { id: "run:x-backup", kind: "routine", botId: "nimbus", title: W.backup, status: "failed", startedAt: at(9, 2), updatedAt: at(9, 4), endedAt: at(9, 4), stepsTruncated: false, files: ["backups/weekly.log"], children: [],
      steps: [{ id: "s1", name: "Bash", input: JSON.stringify({ command: "ls /srv/share/backups", description: W.list }), ok: true, at: at(9, 2) + 8_000 }, { id: "s2", name: "Read", input: JSON.stringify({ file_path: "/srv/share/backups/weekly.log", description: W.read }), ok: false, at: at(9, 3) }] } });
  }
  // The single-run read: the run with its whole report.
  const oneRun = /\/api\/routines\?run=([^&]+)/.exec(url)?.[1];
  if (oneRun) return json({ runs: runs.filter((entry) => entry.id === oneRun).map((entry) => (entry.id === "x-brief" ? { ...entry, report: REPORT } : entry)) });
  if (url.includes("/api/routines/folders")) return json({ folders: [W.reports], routines: [] });
  if (url.includes("/api/routines")) {
    return json({
      routines, runs, folders: start.routineFolders, scope: "mine", allowed: { mine: true, team: true, all: true },
      facets: { teams: [{ id: "t1", name: fr ? "Recherche" : "Research" }], owners: [{ id: "pr_viewer", name: "Sam Rivera" }], botChoices: bots.map((entry) => ({ id: entry.id, name: entry.name })) },
    });
  }
  // The side panel reads these on open. An empty object crashes the team
  // work clock (live is missing) and retries the task list forever.
  if (url.includes("/team-work")) return json({ botId: "ada", at: NOW, team: [], live: [], doneToday: [] });
  if (url.includes("/task-list")) return json({ tasks: [] });
  if (url.includes("/activity")) return json({ items: [], subagents: [], launchedAgents: [] });
  if (url.includes("/api/")) return json({});
  return realFetch(input, init);
};

function galleryReducer(state: AppState, action: Action): AppState {
  try { return reducer(state, action); } catch { return state; }
}
const viewParam = params.get("view") ?? "routines";
const focus = viewParam === "routine-detail" ? { routineId: "r1" }
  : viewParam === "routines-webhooks" ? { section: "webhooks" as const } : {};
const opened = galleryReducer(start, { type: "showProfile", view: isProfileViewName(viewParam) ? viewParam : "routines", ...focus });
const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

function Gallery() {
  const [state, apply] = useReducer(galleryReducer, opened);
  const dispatch = useCallback((action: Action) => apply(action), []);
  const value = useMemo(() => ({ state, dispatch, ...commands }), [state, dispatch]);
  const panelBot = state.settingsOpen ? state.bots.find((bot) => bot.id === state.selectedId) : undefined;
  // &menu= and &run=: what a capture needs open, pressed as a person would once the page has drawn
  useEffect(() => {
    const menu = params.get("menu");
    const runId = params.get("run");
    if (!menu && !runId) return;
    const timer = window.setInterval(() => {
      const target = menu === "new" ? document.querySelector<HTMLElement>("[data-routines-new] > summary")
        : menu === "more" ? document.querySelector<HTMLElement>("[data-page-menu] > summary")
        : document.querySelector<HTMLElement>(`[data-run-log-row="${runId}"] [data-card-row-open]`);
      if (!target) return;
      window.clearInterval(timer);
      target.click();
    }, 100);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <BotEditorStore value={value as never}>
      <ConfirmProvider>
      <div data-gallery-my-profile={state.profileView.view} className="flex h-screen bg-app text-ink">
        {/* the app's content frame, so a skin's card treatment shows as in the app */}
        <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col">
          <MyProfileHost organization={org} onRoutinesBack={() => dispatch({ type: "showChat" })} onOpenRoom={() => {}} />
        </div>
        {panelBot && <BotSettingsDialog bot={panelBot} />}
      </div>
      </ConfirmProvider>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);
