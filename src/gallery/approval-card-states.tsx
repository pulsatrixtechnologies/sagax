/** Isolated gallery for headless captures of the approval card states of
 * #10168, on the real components with synthetic data. Not shipped in the app.
 * ?lang=fr|en&skin=<id>&case=folder|quiet|applied|summary|panel|rule|rule-change|rule-done|secret|secret-done&width=390|1440
 * A composer field stands under the card, so a keyboard answer can be seen
 * to hand the focus back to it. */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { ApprovalCard } from "../components/ApprovalCard";
import { PendingApprovalBox, pendingApprovals } from "../components/PendingApproval";
import { DesktopCapabilitiesProvider } from "../components/DesktopCapabilities";
import { loadLocale, t } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, type Bot, type Message, type useStore } from "../state/store";
import { ruleCardCopy, type RuleRequestCardData } from "../../shared/rule-request";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
const lang = params.get("lang") ?? "fr";
const fr = lang === "fr";
await loadLocale(lang);
const which = params.get("case") ?? "folder";
const width = Number(params.get("width") ?? 1440);

// a long name folds the applied line on a phone, where its mark used to sit alone
const bot = { id: "bot-orla", name: which === "applied" ? "Orla Ledger Desk" : "Orla", color: "violet", threadId: "thread-main", messages: [], tasks: [] } as unknown as Bot;

const row = (card: Record<string, unknown>) => ({
  id: "m-card", role: "bot", kind: "options", at: 1, text: "", from: { botId: bot.id, name: bot.name, color: "violet" },
  card: { title: fr ? "Approbation requise" : "Approval needed", subtitle: "", options: ["Allow", "Deny"], requestId: "req-card", ...card },
} as unknown as Message);

const bash = (command: string) => ({ tool: "Bash", subtitle: command, toolInput: JSON.stringify({ command }), allowSession: true });

function ruleRow(action: "add" | "change", answered?: "allow" | "deny") {
  const sentence = fr
    ? (action === "change" ? "lire les fichiers de Documents et du Bureau, puis en faire un résumé pour la réunion du lundi" : "lire les fichiers de Documents et en faire un résumé pour la réunion du lundi")
    : (action === "change" ? "read files in Documents and Desktop, then sum them up for the Monday meeting" : "read files in Documents and sum them up for the Monday meeting");
  const before = fr ? "lire les fichiers de Documents" : "read files in Documents";
  const reason = fr ? "Tu as permis cette lecture trois fois cette semaine." : "You allowed this read three times this week.";
  const request: RuleRequestCardData = {
    version: 1, requestId: "req-card", botId: bot.id, threadId: "thread-main", ownerId: "person-synthetic",
    scopeBotId: bot.id, scopeBotName: bot.name, createdAt: 1, reason, sentence,
    operation: action === "add"
      ? { action: "add", when: sentence, behavior: "allow", botId: bot.id }
      : { action: "change", ruleId: "rule-1", before: { when: before, behavior: "ask", botId: bot.id, enabled: true }, changes: { when: sentence, behavior: "allow" } },
  };
  // the server's own English copy stays on the card, as the product stores it
  const copy = ruleCardCopy({ action, sentence, behavior: "allow", scopeBotName: bot.name, allBots: false, reason, ...(action === "change" ? { beforeWhen: before } : {}) });
  return row({ title: copy.title, subtitle: copy.detail, options: ["Confirm", "Cancel"], tool: "propose_rule", ruleRequest: request, ...(answered ? { answered } : {}) });
}

function initial(): Message {
  if (which === "folder") {
    const command = { file_path: "/work/reports/quarterly/summary-of-the-quarter.md", content: "Total" };
    return row({
      tool: "Write", subtitle: command.file_path, toolInput: JSON.stringify(command), allowSession: true,
      ownerRule: { tool: "Write", scope: { path: command.file_path }, description: "Edit this file" },
      ownerRuleFolder: { tool: "Write", scope: { folder: "/work/reports/quarterly" }, description: "Edit the folder", writes: true },
    });
  }
  if (which === "quiet") {
    return row({
      ...bash("rm -rf build && npm run deploy -- --target staging"), answered: "allow",
      ruleSaved: { id: "rule-1", behavior: "allow", description: fr ? "Exécuter rm" : "Run rm" },
    });
  }
  if (which === "applied") {
    return row({
      tool: "propose_model", options: ["Confirm", "Cancel"], answered: "allow", autoApplied: true,
      modelRequest: { version: 1, requestId: "req-card", botId: bot.id, threadId: "thread-main", targetBotId: bot.id, targetName: bot.name, selection: { instanceId: "claude", model: "claude-opus-4-8" }, createdAt: 1 },
    });
  }
  if (which === "panel") {
    // the card over the composer, its line under the title kept: it folds on a
    // phone, where the separator dot used to end the first row alone
    return row(bash("rm -rf build && npm run release -- --channel latest --publish"));
  }
  if (which === "summary") {
    const input = { command: "rm -rf build && npm run deploy", description: fr ? "Publier le site" : "Publish the site" };
    return row({ tool: "Bash", subtitle: input.command, toolInput: JSON.stringify(input), allowSession: true });
  }
  if (which === "secret" || which === "secret-done") {
    // a synthetic token, built here: the card must never write it
    const command = `./deploy.sh --token ${"synthetic" + "0".repeat(24)} --target staging`;
    return row({
      ...bash(command),
      ...(which === "secret-done" ? { answered: "allow", ruleSaved: { id: "rule-1", behavior: "allow", description: `${fr ? "Exécuter une commande" : "Run a command"} (${command})` } } : {}),
    });
  }
  if (which === "rule-change") return ruleRow("change");
  if (which === "rule-done") return ruleRow("add", "allow");
  return ruleRow("add");
}

function Gallery() {
  const [message, setMessage] = useState(initial);
  const store = {
    state: { bots: [bot], instances: [], groups: [], routines: [], config: {} },
    // the card settles at the click, as the store does
    dispatch: (action: { type?: string; behavior?: string; settle?: Record<string, unknown> }) => {
      if (action.type !== "decideRequest") return;
      setMessage((current) => ({ ...current, card: { ...current.card!, ...action.settle, answered: action.behavior } } as Message));
    },
    flushBotPatches: async () => null,
  } as unknown as ReturnType<typeof useStore>;
  const narrow = width < 600;
  return (
    <BotEditorStore value={store}>
      <div data-shot="chat" className="flex flex-col gap-3 bg-canvas text-ink" style={{ width, minHeight: narrow ? 520 : 440 }}>
        <div className={`mx-auto flex w-full flex-1 flex-col justify-end gap-3 ${narrow ? "px-3 pt-4" : "max-w-[760px] px-6 pt-6"}`}>
          {which === "panel"
            ? <PendingApprovalBox approvals={pendingApprovals([message])} threadId="thread-main" botFor={() => bot} onCancelTurn={() => {}} />
            : <ApprovalCard bot={bot} message={message} threadId="thread-main" inline={{ bot, conversationBotId: bot.id }} />}
        </div>
        <div data-tour="composer" className={`mx-auto w-full ${narrow ? "px-3 pb-3" : "max-w-[760px] px-6 pb-6"}`}>
          <textarea rows={1} placeholder={t("composer.placeholder.bot", { name: bot.name })} className="block w-full resize-none rounded-2xl border border-hairline bg-card px-4 py-3 text-[14px] text-ink" />
        </div>
      </div>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode><DesktopCapabilitiesProvider><Gallery /></DesktopCapabilitiesProvider></StrictMode>,
);
