/** #9889: the floating approval of the grok layout, one compact line, for the
 * kinds of request it draws and those that keep the whole card. The reader has
 * scrolled up, so the transcript's own card is off screen. Not part of the
 * packaged app. ?lang=<code>&skin=<id>&width=N&height=N&layout=<id>&case=<kind>
 * &hidden=1 (the line hidden from Customize). Synthetic data only. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BotEditorStore, type Bot, type Message, type useStore } from "../state/store";
import { pendingApprovals, type Pending } from "../components/PendingApproval";
import { InlineApproval } from "../components/InlineApproval";
import { ComposerPendingStrip } from "../components/Composer.tsx-parts/ComposerPendingStrip";
import { usePinnedWaiting } from "../components/Composer.tsx-parts/PinnedWaitingCard";
import type { ServedWaitingItem } from "../../shared/waiting-items";
import { CHAT_BUBBLE_WIDTH_CLASS } from "../lib/chat-bubble-width";
import { loadLocale, t } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
const lang = params.get("lang") ?? "fr";
await loadLocale(lang);
const fr = lang === "fr";
const width = Number(params.get("width") ?? 1440);
const height = Number(params.get("height") ?? (width < 600 ? 844 : 900));
const which = params.get("case") ?? "command";
// stored before the app reads them: the layout worn and the line's Customize choice
localStorage.setItem("sagax.interfaceLayout.v1", params.get("layout") ?? "grok");
localStorage.setItem("sagax.approvalLine.v1", params.get("hidden") ? "off" : "on");

const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.includes("/api/auth/session")) return new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } });
  if (url.includes("/api/custom-rules/policy")) return new Response(JSON.stringify({ alwaysAllow: true, orgRules: 0 }), { status: 200, headers: { "content-type": "application/json" } });
  return realFetch(input, init);
};

const bot = { id: "bot-orla", name: "Orla", title: "Chief of Staff", color: "violet", threadId: "thread-main", messages: [], tasks: [] } as unknown as Bot;
const store = {
  state: { bots: [bot], instances: [], groups: [], routines: [], config: { viewer: { principalId: "p-ana" } } },
  dispatch: () => {},
  flushBotPatches: async () => null,
} as unknown as ReturnType<typeof useStore>;

const base = { requestId: "req-ap1", options: ["Allow", "Deny"], title: fr ? "Autorisation requise" : "Approval needed" };
const durable = { version: 1, requestId: "req-ap1", botId: bot.id, threadId: "thread-main", createdAt: 1 };
const review = fr
  ? "Action : créer une routine\nNom : Factures\nHoraire : à chaque courriel reçu\nIdentifiants et clés enregistrés : une fois confirmée.\n\nInstructions:\nClasse chaque facture."
  : "Action: Create routine\nName: Invoices\nSchedule: on each incoming email\nSaved logins and keys: once confirmed.\n\nInstructions:\nFile each invoice.";
const paragraphs = Array.from({ length: 14 }, (_, index) => (fr
  ? `Paragraphe ${index + 1} : voici une ligne du contenu synthétique à approuver avant l'envoi.`
  : `Paragraph ${index + 1}: one line of synthetic content to approve before it is sent.`)).join("\n");
const record = "[#48151](sagax://record/nimbus_desk/ticket/48151)";
// a made-up token, spelled in two halves so no scanner reads one in this file
const fakeToken = `ghp_${"A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"}`;
const files = Array.from({ length: 20 }, (_, i) => `/work/reports/${i === 9 ? "annual-financial-statements-and-review-notes-" : "report-"}${i + 1}.md`);
const grouped = params.has("grouped");
const CASES: Record<string, Record<string, unknown>> = {
  sleep: {
    tool: "mcp__sagax-desktop__write_file",
    subtitle: grouped
      ? fr ? "Remettre 20 fichiers sur Maple après sa mise en veille. Ta règle « Rapports » demande d'abord." : 'Return 20 files to Maple after sleep. Your rule "Reports" asks first.'
      : fr ? "Écrire /work/reports/report-1.md sur Maple, un fichier qui revient après sa mise en veille. Ta règle « Rapports » demande d'abord." : 'Write /work/reports/report-1.md on Maple, a file that returns after its sleep. Your rule "Reports" asks first.',
    toolInput: JSON.stringify(grouped ? { returnPaths: files } : { path: files[0] }),
    heldCode: "approval.held.native",
  },
  email: { tool: "mcp__mail__send_email", subtitle: fr ? "Envoyer un courriel" : "Send an email", toolInput: JSON.stringify({ to: "client@example.test", subject: fr ? "Rapport" : "Report", body: paragraphs }), allowSession: true },
  write: { tool: "Write", subtitle: "/work/reports/summary.md", toolInput: JSON.stringify({ file_path: "/work/reports/summary.md", content: paragraphs }), allowSession: true },
  reviewing: { tool: "Bash", subtitle: "npm publish", reviewing: true, allowSession: true },
  record: { tool: "mcp__desk__add_note", subtitle: fr ? `Ajouter une note au billet ${record}` : `Add a note to ticket ${record}`, toolInput: JSON.stringify({ ticket: record, note: fr ? "Fait" : "Done" }), allowSession: true },
  recordCommand: { tool: "Bash", subtitle: `desk close ${record}`, allowSession: true },
  secret: { tool: "Bash", subtitle: `deploy --token ${fakeToken} --target staging`, allowSession: true },
  command: { tool: "Bash", subtitle: "rm -rf build && npm run deploy -- --target staging", held: fr ? "Attend à cause de ta règle." : "Waits because of your rule.", allowSession: true },
  flags: { tool: "mcp__repo__cleanup", subtitle: fr ? "Nettoyer le dépôt" : "Clean up the repository", toolInput: '{"force":true,"recursive":true,"dry_run":false,"limit":500}', allowSession: true },
  parallel: { tool: "mcp__files__write_file", subtitle: fr ? "Écrire le rapport" : "Write the report", toolInput: '{"file_path":"/work/reports/week.md"}', allowSession: true },
  skill: {
    tool: "stage_skill", subtitle: fr ? "Résume les billets de la semaine." : "Sums up the week's tickets.",
    skillRequest: { action: "create", name: "resume-hebdo", preview: "# resume-hebdo", sha256: "a".repeat(64), files: [{ path: "SKILL.md", content: "# resume-hebdo" }], warnings: [] },
  },
  routine: { tool: "schedule_routine", subtitle: fr ? "Du lundi au vendredi à 9 h" : "Weekdays at 09:00", routineRequest: { ...durable, operation: { action: "delete", routineId: "r", expectedUpdatedAt: 1 } } },
  profile: { tool: "update_profile", subtitle: fr ? "Changer le titre pour Teneuse de livres" : "Change the title to Bookkeeper", profileRequest: { ...durable, targetBotId: bot.id, targetName: bot.name, changes: { title: "Bookkeeper" } } },
  review: { tool: "schedule_routine", subtitle: review, routineRequest: { ...durable, operation: { action: "create", routine: {} }, reviewFirst: true, shown: "print-of-the-request" } },
  rule: {
    tool: "propose_rule", subtitle: fr ? "Ajouter une règle : lire les rapports." : "Add a rule: read the reports.",
    ruleRequest: {
      ...durable, ownerId: "person", scopeBotId: bot.id, scopeBotName: bot.name, reason: fr ? "Trois lectures cette semaine." : "Three reads this week.",
      sentence: fr ? "lire les rapports" : "read the reports", operation: { action: "add", when: fr ? "lire les rapports" : "read the reports", behavior: "allow", botId: bot.id },
    },
  },
};
const approvalMessage = {
  id: "ap1", role: "bot", kind: "options", at: 5, text: "", from: { botId: bot.id, name: bot.name, color: "violet" },
  card: { ...base, ...CASES[which] },
} as unknown as Message;
const parallel = which === "parallel";
const pending: Pending = { ...pendingApprovals([approvalMessage])[0]!, ...(parallel ? { threadId: "thread-side", parallelTitle: fr ? "Ménage de nuit" : "Nightly cleanup" } : {}) };
const threadId = parallel ? "thread-side" : "thread-main";
const bubbles = Array.from({ length: 24 }, (_, index) => (fr
  ? `Orla : message ${index + 1} du fil, autour de la demande.`
  : `Orla: thread message ${index + 1}, around the request.`));

function Gallery() {
  const items: ServedWaitingItem[] = [{
    id: "req-ap1", kind: "approval", botId: bot.id, botName: bot.name, threadId, messageId: approvalMessage.id, at: 5, ageMs: 0,
    title: "", text: "", options: [], answerWith: "text" as const, freeText: true, skippable: true as const, message: approvalMessage,
  }];
  const pinned = usePinnedWaiting(items, "thread-main", [], [pending], true);
  const bubble = (text: string) => <div key={text} className={`rounded-[18px] bg-card px-3 py-[7px] text-[13px] leading-5 text-ink ${CHAT_BUBBLE_WIDTH_CLASS.fit}`}>{text}</div>;
  return (
    <div data-shot="chat" data-approval-column="" className="flex flex-col bg-canvas text-ink" style={{ width, height }}>
      <div className="flex h-12 shrink-0 items-center border-b border-hairline px-4 text-[14px] font-semibold">Orla · Chief of Staff</div>
      <div className="relative min-h-0 flex-1">
        <div data-virtual-root="" className="h-full overflow-y-auto overscroll-y-contain px-4 pb-48">
          <div className="mx-auto flex max-w-[760px] flex-col gap-3 pt-4">
            {bubbles.slice(0, 2).map(bubble)}
            {/* a parallel task's request has no card in this conversation */}
            {!parallel && <InlineApproval pending={pending} threadId="thread-main" bot={bot} askerName={bot.name} />}
            {bubbles.slice(2).map(bubble)}
          </div>
        </div>
        <div data-composer-dock="" className="pointer-events-none absolute inset-x-0 bottom-0 z-[2]">
          <div className="pointer-events-auto mx-auto w-full max-w-[760px] px-3 pb-3 md:px-6 md:pb-6">
            <ComposerPendingStrip bot={bot} pinned={pinned} threadId="thread-main" storeBots={[bot]} approvalBotFor={() => bot} onCancelTurn={() => {}} />
            <div className="rounded-2xl border border-hairline bg-card px-4 py-3 text-[14px] text-ink-secondary">{t("composer.placeholder.approval")}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode><BotEditorStore value={store}><Gallery /></BotEditorStore></StrictMode>,
);
