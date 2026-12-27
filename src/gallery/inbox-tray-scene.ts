// The Inbox tray's gallery scene [D-20261212-052]: synthetic requests,
// notices, history and journal, and the routes that serve them, for the
// pages that draw the real tray (approvals-page.html alone on a plain
// ground; app-shell-sidebar.html?tray=… inside the real shell, over the real
// sidebar and conversation). Every name is invented. Not shipped.
//
// ?tray=three   a question, a permission and a lost-access notice wait (the bell says 3)
//      =one     one permission waits
//      =none    nothing waits
//      =closed  three wait, the tray stays closed (the bell and its count)
//      =history | journal   the tray on that tab
//      =ignored the Ignored view, one request set aside
//      =groups  one bot asked the same thing three times, and two near copies beside it [D-20261212-104]
//      =routine | act   one card whose yes covers its words (wire.ts wholeText), &steps=<n> steps long (default 1)
// &n=0|3|40 &scope=org &today=1 &routine=1 &xpost=1 &held=1 &notices=1 keep
// the meaning they had on the Approvals screen's page.
import type { InboxApproval, InboxHeldSignal, InboxHistoryEntry, InboxLostAccess, InboxPayload, InboxTab } from "../../shared/approvals-inbox";
import type { JournalEntry, JournalPayload, RuleTestResult } from "../../shared/action-journal";
import { publishInboxNotices, type InboxNotice } from "@/lib/inbox-notices";
import { openInboxTray } from "@/lib/inbox-tray";
import { t } from "@/lib/i18n";
import { limitLine } from "@/lib/limit-resets";
import type { Message } from "@/state/store";

export interface InboxSceneBot { id: string; name: string }

const params = new URLSearchParams(location.search);
const TRAY = params.get("tray") ?? "";
const FR = (params.get("lang") ?? "fr").startsWith("fr");
const MOCK = ["three", "one", "none", "closed", "ignored", "history", "journal"].includes(TRAY);
const COUNT = MOCK ? (TRAY === "none" ? 0 : TRAY === "one" ? 1 : 2) : Number(params.get("n") ?? 3);
const ORG = params.get("scope") === "org";
const ROUTINE = params.get("routine") === "1";
const TODAY = params.get("today") === "1";
const HELD = params.get("held") === "1";
const XPOST = params.get("xpost") === "1";
const NOW = Date.now();
const MIN = 60_000;

let BOTS: readonly InboxSceneBot[] = [
  { id: "b-nova", name: "Nova" },
  { id: "b-pixel", name: "Pixel" },
  { id: "b-echo", name: "Echo" },
  { id: "b-atlas", name: "Atlas" },
];

function permission(i: number, botIndex: number, ageMin: number, tool: string, input: unknown, patch: Partial<InboxApproval> = {}, cardPatch: Record<string, unknown> = {}): InboxApproval {
  const bot = BOTS[botIndex % BOTS.length]!;
  const json = JSON.stringify(input);
  const message = {
    id: `m${i}`, role: "bot", kind: "options", at: NOW - ageMin * MIN,
    card: {
      title: "Approval needed",
      subtitle: tool === "Bash" ? (input as { command: string }).command : json,
      toolInput: json,
      options: ["Allow", "Deny"],
      requestId: `req-${i}`,
      tool,
      ...(tool === "Bash" ? { commandAllowlist: { command: (input as { command: string }).command, cwd: "~/Projets/app", providerInstanceId: "claude" }, allowSession: true } : { allowSession: true }),
      ...cardPatch,
    },
  } as unknown as Message;
  return {
    key: `t${i}:req-${i}`, threadId: `t${i}`, requestId: `req-${i}`, botId: bot.id, botName: bot.name,
    threadTitle: ["Nettoyage du dépôt", "Suivi des billets", "Rapport mensuel", "Migration du cluster"][i % 4],
    scope: "mine", kind: "permission", at: NOW - ageMin * MIN, decidable: true, bulk: true,
    destination: "computer", tool, message, ...patch,
  };
}

const DEPLOY = { title: "Déploiement de la version", text: "Quel environnement dois-je mettre à jour en premier ?", options: [["Préproduction", "Les testeurs internes"], ["Production", "Tout le monde"], ["Les deux, dans cet ordre"]] };

function question(i: number, botIndex: number, ageMin: number, words: { title: string; text: string; options: string[][] } = DEPLOY): InboxApproval {
  const bot = BOTS[botIndex % BOTS.length]!;
  const message = {
    id: `m${i}`, role: "bot", kind: "options", at: NOW - ageMin * MIN,
    card: {
      title: "Question", subtitle: "", options: [], requestId: `req-${i}`, tool: "AskUserQuestion", requestType: "question",
      questionRequest: { version: 1, questions: [{ question: words.text, options: words.options.map(([label, description]) => ({ label: label!, ...(description ? { description } : {}) })) }] },
    },
  } as unknown as Message;
  return {
    key: `t${i}:req-${i}`, threadId: `t${i}`, requestId: `req-${i}`, botId: bot.id, botName: bot.name, threadTitle: words.title,
    scope: "mine", kind: "question", at: NOW - ageMin * MIN, decidable: true, bulk: "question", message,
  };
}

/** The approved mock-up's own stack: a question an hour old, a command four minutes old. */
function mockFixtures(n: number): InboxApproval[] {
  const command = permission(0, 1, 4, "Bash", { command: "rm -rf build/ && pnpm build" }, { risk: "execute", threadTitle: FR ? "Nettoyage du dépôt" : "Repository cleanup" });
  const ask = question(1, 0, 62, FR
    ? { title: "Rapport de la semaine", text: "Le rapport de la semaine est prêt. Je le range où ?", options: [["Dossier Rapports", "Avec ceux des autres semaines"], ["Page de l'équipe", "Visible par tout le monde"], ["Les deux"]] }
    : { title: "Weekly report", text: "This week's report is ready. Where do I file it?", options: [["Reports folder", "With the other weeks"], ["Team page", "Everyone can see it"], ["Both"]] });
  return n >= 2 ? [ask, command] : n === 1 ? [command] : [];
}

/** [D-20261212-104] One bot, one conversation, the same answers. The same question raised three
 * times is one group. A move and its reverse are two questions: they stay side by side. */
function groupFixtures(): InboxApproval[] {
  const title = FR ? "Ménage des dossiers" : "Folder cleanup";
  const options = FR ? [["Oui"], ["Non"]] : [["Yes"], ["No"]];
  const same = FR ? "Remplacer le gabarit Alpha par le gabarit Beta ?" : "Replace the Alpha template with the Beta template?";
  const there = FR ? "Déplacer les fichiers de Paris vers Québec ?" : "Move the files from Paris to Québec?";
  const back = FR ? "Déplacer les fichiers de Québec vers Paris ?" : "Move the files from Québec to Paris?";
  const asked = [[same, 41], [there, 33], [same, 22], [back, 14], [same, 3]] as const;
  return asked.map(([text, age], i) => ({ ...question(i, 0, age, { title, text, options }), threadId: "t-groups", key: `t-groups:req-${i}` }));
}

/** A routine to create, or what a bot would do: a yes to it covers its words, and it offers "Always allow". */
function wordsFixture(routine: boolean): InboxApproval {
  const steps = Array.from({ length: Number(params.get("steps")) || 1 }, (_, i) => FR ? `${i + 1}. Lis le message ${i + 1}, puis classe-le.` : `${i + 1}. Read message ${i + 1}, then file it.`);
  const name = FR ? "Factures" : "Invoices";
  const subtitle = routine ? `${FR ? "Nom : " : "Name: "}${name}\n\nInstructions${FR ? " " : ""}:\n${steps.join("\n")}` : `${name} · ${steps.join(" ")}`;
  return permission(960, 0, 2, routine ? "schedule_routine" : "agents__sagax_act", { target: { routine: name } }, { threadTitle: name }, {
    title: FR ? `Planifier « ${name} » ?` : `Schedule “${name}”?`, subtitle, wholeText: subtitle.length, allowSession: undefined,
    ownerRule: { tool: "sagax:routine", scope: { action: "create" }, description: FR ? "Créer des routines" : "Create routines" },
    ...(routine
      ? { options: FR ? ["Confirmer", "Annuler"] : ["Confirm", "Cancel"], routineRequest: { version: 1, requestId: "req-960", botId: BOTS[0]!.id, threadId: "t960", createdAt: NOW, operation: { action: "create", routine: {} } } }
      : { botActRequest: { id: "req-960" } }),
  });
}

function fixtures(n: number): InboxApproval[] {
  if (TRAY === "routine" || TRAY === "act") return [wordsFixture(TRAY === "routine")];
  if (TRAY === "groups") return groupFixtures();
  if (MOCK) return mockFixtures(n);
  const out: InboxApproval[] = [];
  const base = [
    () => XPOST
      ? permission(0, 0, 4, "mcp__x__create_post", { text: "A sample build is live.\n\nIt shows how a draft looks before it is posted.\n\nTell us what you think." }, { risk: "write" })
      : permission(0, 0, 4, "Bash", { command: "rm -rf build/ && pnpm build" }, { risk: "execute" }),
    () => question(1, 1, 75),
    () => permission(2, 2, 26 * 60, "mcp__linear__create_issue", { title: "Corriger la page de connexion", team: "Web" }, { risk: "write", needsKey: true, bulk: "needs-key" }),
  ];
  for (let i = 0; i < n; i++) {
    if (i < base.length) { out.push(base[i]!()); continue; }
    // a send in the person's name: answered on its own card, never in a bulk answer
    if (i === 6) { out.push(permission(i, i, 18, "mcp__outlook__send_mail", { to: "client@example.com", subject: "Suivi de votre demande" }, { risk: "write", bulk: "special" }, { outboundRequest: { tool: "mcp__outlook__send_mail", app: "Outlook" } })); continue; }
    const kind = i % 5;
    if (kind === 0) out.push(question(i, i, i * 7));
    else if (kind === 1) out.push(permission(i, i, i * 9, "Read", { file_path: `/Users/ada/Projets/app/docs/guide-${i}.md` }, { risk: "read" }));
    else if (kind === 2) out.push(permission(i, i, i * 31, "Bash", { command: `git push origin feat/lot-${i}` }, { risk: "execute" }));
    else if (kind === 3) out.push(permission(i, i, i * 3, "WebFetch", { url: "https://example.com/docs/guide" }, { risk: "read" }));
    else out.push(permission(i, i, i * 50, "mcp__github__list_issues", { repo: "example/app", state: "open" }, { risk: "read" }));
  }
  if (TODAY) {
    // #2689: a bot's "needs you" card and a proactive proposal in the same box
    const attention = { id: "m-att", role: "bot", at: NOW - 38 * 60 * MIN,
      attention: { kind: "needs", items: [{ text: "Approuver la facture de novembre" }, { text: "Le fournisseur attend une réponse avant vendredi" }], botId: "b-pixel", botName: "Pixel", threadId: "t-att", sourceMessageId: "src" } } as unknown as Message;
    out.push({ key: "t-att:attention:m-att", threadId: "t-att", requestId: "attention:m-att", botId: "b-pixel", botName: "Pixel", threadTitle: "Factures", scope: "mine", kind: "attention", at: NOW - 38 * 60 * MIN, decidable: true, bulk: "question", message: attention });
    const proposal = { id: "m-pro", role: "bot", kind: "options", at: NOW - 95 * MIN,
      card: { title: "Nouveau courriel de Carla : « Contrat à signer »", subtitle: "Je peux le lire et préparer une réponse. On y va ?", options: ["Oui, vas-y", "Non merci"], proactiveProposal: { id: "pp1" } } } as unknown as Message;
    out.push({ key: "t-pro:proactive:pp1", threadId: "t-pro", requestId: "proactive:pp1", botId: "b-echo", botName: "Echo", scope: "mine", kind: "proposal", proactiveId: "pp1", at: NOW - 95 * MIN, decidable: true, bulk: "proposal", message: proposal });
  }
  if (ROUTINE && n > 0) {
    out.push(permission(950, 3, 30 * 60, "WebFetch", { url: "https://example.com/rapports/matin" }, { risk: "read", routineName: "Revue du matin", threadTitle: "Revue du matin · 4 nov., 9 h 00", destination: "sandbox" }));
  }
  if (ORG && n > 0) {
    out.push({ ...permission(900, 3, 12, "Bash", { command: "kubectl rollout restart deploy/web" }, { risk: "execute", destination: "server", bulk: "special" }, { adminApproval: true }), scope: "org", ownerName: "Bob" });
    out.push({ key: "t901:req-901", threadId: "t901", requestId: "req-901", botId: "b-other", botName: "Orion", scope: "team", kind: "permission", at: NOW - 140 * MIN, decidable: false, bulk: "not-yours", waitingOn: "owner", waitingOnName: "Carla", ownerName: "Carla", tool: "Bash", risk: "execute" });
  }
  return out;
}

let pending: InboxApproval[] = [];
let ignored: InboxApproval[] = [];
const history: InboxHistoryEntry[] = [
  { at: new Date(NOW - 8 * MIN).toISOString(), decision: "user-approved", who: "Ada", botName: "Nova", tool: "Bash", summary: "pnpm test:unit --shards 4", threadId: "h1" },
  { at: new Date(NOW - 42 * MIN).toISOString(), decision: "user-denied", who: "Ada", botName: "Pixel", tool: "Bash", summary: "rm -rf ~/Library/Caches", threadId: "h2" },
  { at: new Date(NOW - 3 * 60 * MIN).toISOString(), decision: "user-approved", who: "Ada", botName: "Echo", question: true, summary: "Production", threadId: "h3" },
  { at: new Date(NOW - 26 * 60 * MIN).toISOString(), decision: "user-approved", who: "Bob (console)", botName: "Atlas", tool: "mcp__linear__create_issue", summary: "Corriger la page de connexion", via: "console", threadId: "h4" },
  { at: new Date(NOW - 50 * 60 * MIN).toISOString(), decision: "user-undone", who: "Ada", botName: "Nova", tool: "Write", summary: "docs/notes.md", threadId: "h5" },
];

let held: InboxHeldSignal[] = HELD ? [
  { at: NOW - 9 * 60 * MIN, botId: "b-nova", botName: "Nova", threadId: "t-held-1", title: "Nova", body: FR ? "Sauvegarde de nuit terminée : 2 tâches en échec sur le serveur de fichiers." : "Nightly backup finished: 2 jobs failed on the file server." },
  { at: NOW - 7 * 60 * MIN, botId: "b-pixel", botName: "Pixel", threadId: "t-held-2", title: FR ? "Rapport hebdomadaire" : "Weekly report", body: FR ? "Le rapport de la semaine est prêt dans ton dossier." : "This week's report is ready in your folder." },
  { at: NOW - 6 * 60 * MIN, botId: "b-echo", botName: "Echo", threadId: "t-held-3", title: "Echo", body: FR ? "3 nouveaux billets assignés à ton équipe depuis 22 h." : "3 new tickets assigned to your team since 10 PM." },
] : [];
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const entries: JournalEntry[] = [
  { key: "e1", at: minutesAgo(3), botId: "bot-nova", botName: "Nova", threadId: "t1", requestId: "r1", tool: "Bash", summary: "rm -rf ~/Projets/demo/build", outcome: "denied", decider: "custom-rule", source: "custom-rule-deny", ruleText: "supprimer des fichiers dans ~/Projets", ruleBehavior: "deny" },
  { key: "e2", at: minutesAgo(9), botId: "bot-nova", botName: "Nova", threadId: "t1", requestId: "r2", tool: "Read", summary: "~/Projets/demo/README.md", outcome: "allowed", decider: "custom-rule", source: "custom-rule", ruleText: "lire des fichiers dans ~/Projets", ruleBehavior: "allow", ran: "ran" },
  { key: "e3", at: minutesAgo(14), botId: "bot-atlas", botName: "Atlas", threadId: "t2", requestId: "r3", tool: "mcp__mail__send_email", summary: "À : equipe@example.com, Objet : Résumé de la semaine", outcome: "allowed", decider: "person", source: "user", askedBy: "level", askedSource: "no-grant", answeredBy: "@self" },
  { key: "e4", at: minutesAgo(22), botId: "bot-atlas", botName: "Atlas", threadId: "t2", requestId: "r4", tool: "Write", summary: "~/Documents/rapport.md", outcome: "asked", decider: "level", source: "no-grant" },
  { key: "e5", at: minutesAgo(40), botId: "bot-nova", botName: "Nova", threadId: "t3", requestId: "r5", tool: "Bash", summary: "npm test", outcome: "failed", decider: "full-access", source: "owner-bypass", ran: "failed" },
  { key: "e6", at: minutesAgo(65), botId: "bot-nova", botName: "Nova", threadId: "t3", requestId: "r6", tool: "mcp__agents__create_agent", outcome: "asked", decider: "level", source: "no-grant", guard: { allow: false, reason: "not_granted", mode: "shadow", scope: "agents:admin" } },
  { key: "e7", at: minutesAgo(130), botId: "bot-atlas", botName: "Atlas", threadId: "t4", requestId: "r7", tool: "mcp__files__delete_file", summary: "/srv/partage/ancien.csv", outcome: "denied", decider: "org-rule", source: "custom-rule-deny", ruleText: "supprimer des fichiers partagés", ruleBehavior: "deny" },
  { key: "e8", at: minutesAgo(200), botId: "bot-atlas", botName: "Atlas", threadId: "t4", requestId: "r8", tool: "WebFetch", outcome: "expired", decider: "expired", source: "timeout", askedBy: "level", askedSource: "no-grant" },
  { key: "e9", at: minutesAgo(260), botId: "bot-nova", botName: "Nova", threadId: "t1", tool: "Grep", outcome: "allowed", decider: "no-card", ran: "ran" },
  { key: "e10", at: minutesAgo(320), botId: "bot-nova", botName: "Nova", threadId: "t1", requestId: "r10", tool: "Edit", summary: "~/Projets/demo/src/app.ts", outcome: "allowed", decider: "always-allow", source: "owner-rule", ruleText: "Modifier ~/Projets/demo/src/app.ts", ran: "ran" },
];
const journalPayload: JournalPayload = { entries, days: 7 };
const testResult: RuleTestResult = {
  days: 7, scanned: 10, matched: 2, counts: { allowed: 0, asked: 0, denied: 2, cardStays: 0, changed: 1 },
  hits: [
    { key: "e10", at: minutesAgo(320), botName: "Nova", tool: "Edit", summary: "~/Projets/demo/src/app.ts", actual: "allowed", would: "denied", changed: true },
    { key: "e1", at: minutesAgo(3), botName: "Nova", tool: "Bash", summary: "rm -rf ~/Projets/demo/build", actual: "denied", would: "denied", changed: false },
  ],
};


/** A bot stopped by a refused engine access [D-20261211-016]: served with the
 * count, so the shell's own notice source says it in the app's words. */
function lostAccess(): InboxLostAccess[] {
  if (!MOCK || TRAY === "one" || TRAY === "none") return [];
  const bot = BOTS[2 % BOTS.length]!;
  return [{ botId: bot.id, botName: bot.name, cause: "signed_out", instanceId: "sample-engine", engine: FR ? "Moteur exemple" : "Sample engine", at: NOW - 12 * MIN }];
}

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** The Inbox's routes, answered from the fixtures; null for any other address. */
export function inboxSceneRoute(url: URL, init?: RequestInit): Response | null {
  if (url.pathname === "/api/approvals/journal/test") return reply(200, testResult);
  if (url.pathname === "/api/approvals/journal") return reply(200, journalPayload);
  if (url.pathname === "/api/approvals") {
    if (url.searchParams.get("count") === "1") return reply(200, { count: pending.length, lostAccess: lostAccess() });
    const payload: InboxPayload = { pending, history: url.searchParams.get("history") === "1" ? history : [], scopes: { org: ORG, team: ORG }, lostAccess: lostAccess(),
      ...(url.searchParams.get("ignored") === "1" ? { ignored } : {}), ...(held.length ? { held } : {}) };
    return reply(200, payload);
  }
  if (url.pathname === "/api/approvals/ignored") {
    const body = JSON.parse(String(init?.body ?? "{}")) as { threadId: string; requestId: string; ignored: boolean };
    const key = `${body.threadId}:${body.requestId}`;
    const entry = [...pending, ...ignored].find((each) => each.key === key);
    pending = pending.filter((each) => each.key !== key);
    ignored = ignored.filter((each) => each.key !== key);
    if (entry) (body.ignored ? ignored : pending).push(entry);
    return reply(200, { ok: true });
  }
  if (url.pathname === "/api/approvals/bulk") {
    const body = JSON.parse(String(init?.body ?? "{}")) as { decision: string; items: Array<{ threadId: string; requestId: string }> };
    const keys = new Set(body.items.map((item) => `${item.threadId}:${item.requestId}`));
    pending = pending.filter((entry) => !keys.has(entry.key));
    return reply(200, { decision: body.decision, answered: keys.size, results: [...keys].map((key) => ({ key, ok: true })) });
  }
  const respond = /^\/api\/threads\/([\w-]+)\/(?:respond|skip)$/.exec(url.pathname);
  if (respond) {
    const body = JSON.parse(String(init?.body ?? "{}")) as { requestId: string };
    pending = pending.filter((entry) => !(entry.threadId === respond[1] && entry.requestId === body.requestId));
    return reply(200, { ok: true });
  }
  if (url.pathname === "/api/approvals/held/read") {
    const body = JSON.parse(String(init?.body ?? "{}")) as { upTo: number };
    const before = held.length;
    held = held.filter((item) => item.at > body.upTo);
    return reply(200, { ok: true, cleared: before - held.length });
  }
  if (url.pathname === "/api/approvals/handled") {
    const body = JSON.parse(String(init?.body ?? "{}")) as { messageId: string };
    pending = pending.filter((entry) => entry.requestId !== `attention:${body.messageId}`);
    return reply(200, { ok: true });
  }
  const proactive = /^\/api\/bots\/[\w-]+\/proactive\/([\w-]+)$/.exec(url.pathname);
  if (proactive) {
    pending = pending.filter((entry) => entry.proactiveId !== proactive[1]);
    return reply(200, { ok: true });
  }
  return null;
}

/** The notices that moved into the Inbox, in the app's own words (a page without the shell's source publishes them itself). */
export function publishSceneNotices(): void {
  const sample: InboxNotice[] = [];
  const close = (id: string) => () => { sample.splice(sample.findIndex((notice) => notice.id === id), 1); publishInboxNotices([...sample]); };
  // [D-20261211-016] a bot stopped by a refused engine access, said once with the button that fixes it
  const lostWords = { bot: "Scout", engine: FR ? "Moteur exemple" : "Sample engine" };
  sample.push(
    { id: "lost-access", family: "fix", title: t("inbox.lostAccess.title", lostWords), body: t("inbox.lostAccess.planAccess"), action: { label: t("access.chooseModel"), run: () => {} }, dismiss: close("lost-access") },
    { id: "lost-sign-in", family: "fix", title: t("inbox.lostAccess.title", { ...lostWords, bot: "Nova" }), body: t("inbox.lostAccess.signedOut"), action: { label: t("engineConnect.reconnect", { name: lostWords.engine }), run: () => {} }, dismiss: close("lost-sign-in") },
    { id: "routines", family: "fix", title: t("inbox.routines.problems", { count: 2 }), action: { label: t("routines.logs"), run: () => {} }, dismiss: close("routines") },
    { id: "account", family: "wait", title: FR ? "Compte exemple" : "Sample account", body: t("providers.summary.reconnect"), action: { label: t("providers.do.signInAgain"), run: () => {} }, dismiss: close("account") },
    { id: "limit", family: "fix", title: limitLine({ engine: "claude", name: "Claude", driver: "claude", window: "weekly", usedPercent: 100, resetsAt: NOW + 5 * 60 * MIN, blocked: true }), action: { label: t("settings.section.usage"), run: () => {} }, dismiss: close("limit") },
    { id: "tip", family: "tip", title: t("onboarding.shared.title"), body: t("onboarding.shared.body"), action: { label: t("onboarding.spot.gotIt"), run: () => {} }, dismiss: close("tip") },
  );
  publishInboxNotices([...sample]);
}

/** Whether this address asks for the tray's scene. */
export const inboxSceneAsked = Boolean(TRAY);

/** Builds the fixtures on the page's own bots (their mascots are drawn), and
 * opens the tray as the address asks. Call once the page is mounted. */
export function startInboxScene(bots?: readonly InboxSceneBot[]): void {
  if (bots?.length) BOTS = bots;
  pending = fixtures(COUNT);
  if (TRAY === "ignored") ignored = pending.splice(0, 1);
  if (TRAY === "closed") return;
  const tab: InboxTab = TRAY === "history" || params.get("tab") === "history" ? "history" : TRAY === "journal" || params.get("tab") === "journal" ? "journal" : "pending";
  openInboxTray({ filters: { tab, ...(TRAY === "ignored" ? { scope: "ignored" as const } : {}) } });
}
