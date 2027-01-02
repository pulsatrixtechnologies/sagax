// The conversation side of a lid-close return (#8850), from what the server
// already has: whether a conversation is still there for that person, the
// activity rows that say what came back, and the rules that hold a write.
// Given to DesktopBridges at construction (server/index.ts).
//
// The rules are the ones a write of an awake computer meets before it runs
// (server/runtime-events/request-opened.ts): the organization's and the
// person's rules in words (Refuse, Ask first), then the person's own Refuse
// and Ask first rules on the tool. Refuse wins over Ask first. An allow rule
// answers nothing here: the write was allowed when the bot asked for it.
// The Ask first card is the server's own approval card (confirmHeldCard):
// Allow or Deny, in the conversation, which no level answers.
//
// It also hands the bridge the server's at-rest reader, note and root
// registration (server/encryption/content-at-rest.ts, through the host: that
// module's own imports reach the desktop bridge, so nothing the bridge loads
// may import it): a bundle is sealed as the rest of its conversation is.
import { computerWaitDuration, computerStoppedWaitingText } from "../computer/computer-wait.ts";
import { randomUUID } from "node:crypto";

import { matchOwnerRule, type OwnerRule } from "../approvals/owner-approval.ts";
import { reviewCustomRules, serverHome, type CustomRuleCall } from "../rules/custom-rules-review.ts";
import type { CustomRule } from "../../shared/custom-rules.ts";
import { LID_HANDOFF_DIR_NAME } from "../lid-handoff.ts";
import type { LidReturnHost, LidRule, LidWrite } from "./lid-return.ts";
import { lidReturnAskSummary, lidReturnLines, lidRoomUpdate } from "./lid-return-text.ts";

/** The tool a bot writes a file on a person's computer with, as rules name it. */
const DESKTOP_WRITE = "mcp__sagax-desktop__write_file";

type Bot = { id: string; color?: string; name?: string; modelSelection?: { instanceId?: string } };
type Host = {
  bus: { publish: NonNullable<LidReturnHost["publishWait"]> };
  turnStartFor?: LidReturnHost["turnStartFor"];
  store: {
    bot(id: string): Bot | undefined;
    taskByThread(botId: string, threadId: string): unknown;
    groupByThread(threadId: string): unknown;
    appendMessage(threadId: string, message: { role: "bot"; from?: { botId: string; name: string; color: string } } & ({ kind: "activity"; tool: { name: string; ok: boolean } } | { kind: "text"; text: string; desktopWait?: true })): unknown;
  };
  languageOfPerson(person: string): string;
  botThreadReadable(bot: Bot, threadId: string, viewerId: string): boolean;
  groupVisible(group: unknown, viewerId: string): boolean;
  customRules: { rulesOf(ownerId: string, botId?: string): CustomRule[] };
  ownerApprovals: { rulesOf(ownerId: string, botId?: string): OwnerRule[] };
  ruleProductsOf(botId: string): Record<string, unknown>;
  effectiveBotOwner(bot: Bot): string;
  confirmHeldCard(request: { threadId: string; botId: string; tool: string; summary: string; toolInput: string; once: true; lidReturn: true; destinationAnswerer: string }): Promise<"allow" | "deny" | "timeout">;
  appendDecision(dataDir: string, row: Record<string, unknown>): void;
  DATA_DIR: string;
  readAtRestSync(path: string): Buffer;
  noteAtRestWrite(path: string, scope: { thread: string }): void;
  registerAtRestRoot(root: { id: string; dir: string; context(relativePath: string): string; files(): Array<{ path: string; scope: { thread: string } }> }): void;
};

/** The write as the bot's own tool call names it. */
const callInput = (write: LidWrite) => JSON.stringify({ path: write.path, content: write.content, ...(write.encoding ? { encoding: write.encoding } : {}) });

export function createLidReturnHost(getHost: () => unknown): LidReturnHost {
  const host = () => getHost() as Host;
  const threadOpen: LidReturnHost["threadOpen"] = ({ person, botId, threadId }) => {
    const { store, botThreadReadable, groupVisible } = host();
    const bot = store.bot(botId);
    if (!bot) return false;
    // A room's conversation: still a room this person sees. Else the bot's
    // own conversation: still there, and still this person's to read.
    const group = store.groupByThread(threadId);
    if (group) return groupVisible(group, person);
    return Boolean(store.taskByThread(botId, threadId)) && botThreadReadable(bot, threadId, person);
  };
  const rule = (write: LidWrite): LidRule | null => {
    if (write.parts) {
      let ask: LidRule | null = null;
      for (const content of write.parts()) {
        const held = rule({ ...write, parts: undefined, content });
        if (held?.behavior === "deny") return held;
        if (held) ask = held;
      }
      return ask;
    }
    const { store, customRules, ownerApprovals, ruleProductsOf, effectiveBotOwner } = host();
    const bot = store.bot(write.botId);
    if (!bot) return null;
    const input = callInput(write);
    const call: CustomRuleCall = { tool: DESKTOP_WRITE, input, summary: `Write ${write.path}`, ...(bot.modelSelection?.instanceId ? { providerInstanceId: bot.modelSelection.instanceId } : {}) };
    const words = reviewCustomRules(customRules.rulesOf(write.person, bot.id), call, bot.id, serverHome(), { ...ruleProductsOf(bot.id), startedBy: write.startedBy }).decision;
    const inWords = (behavior: "deny" | "ask"): LidRule | null => (words.kind === behavior ? { id: words.rule.id, behavior, words: words.rule.when, ...(words.rule.org ? { org: true as const } : {}) } : null);
    // The strongest rule that covers the call: Refuse, then Ask first, then an allow, which holds nothing.
    const own = matchOwnerRule(ownerApprovals.rulesOf(write.person, bot.id), { ownerId: write.person, botOwnerId: effectiveBotOwner(bot), botId: bot.id, tool: DESKTOP_WRITE, input });
    const onTool = (behavior: "deny" | "ask"): LidRule | null => (own?.behavior === behavior ? { id: own.id, behavior, words: own.description, own: true } : null);
    return inWords("deny") ?? onTool("deny") ?? inWords("ask") ?? onTool("ask");
  };
  return {
    waitNotice(input) {
      if (!threadOpen(input)) return;
      const { store, languageOfPerson } = host();
      // Personal file returns stay out of room history, as in announce below.
      if (store.groupByThread(input.threadId)) return;
      const french = languageOfPerson(input.person).toLowerCase().startsWith("fr");
      const duration = computerWaitDuration(input.limitMs, french);
      const text = input.returning
        ? french ? "Le retour du fichier est en attente." : "The file return is pending."
        : input.expired
        ? french ? `J’ai cessé d’attendre ton ordinateur après ${duration}. Le fichier est gardé sur le serveur pour être remis au réveil de ton ordinateur.`
          : `${computerStoppedWaitingText(undefined, input.limitMs)} The file is kept on the server for return when the computer wakes up.`
        : french ? `J’attends le réveil de ton ordinateur pendant au plus ${duration}. Tu peux arrêter le tour.`
          : `Waiting for your computer to wake up for up to ${duration}. You can stop the turn.`;
      store.appendMessage(input.threadId, { role: "bot", kind: "text", desktopWait: true, text });
    },
    publishWait: event => host().bus.publish(event),
    turnStartFor: threadId => host().turnStartFor?.(threadId) ?? "person",
    threadOpen,
    rule,
    atRest: {
      read: (path) => host().readAtRestSync(path).toString("utf8"),
      note: (path, threadId) => host().noteAtRestWrite(path, { thread: threadId }),
      register: (root, files) => host().registerAtRestRoot({
        id: LID_HANDOFF_DIR_NAME,
        dir: root,
        context: (relativePath) => `${LID_HANDOFF_DIR_NAME}/${relativePath}`,
        files: () => files().map(({ path, threadId }) => ({ path, scope: { thread: threadId } })),
      }),
    },
    async ask(input) {
      if (!threadOpen(input)) return "timeout";
      const summary = lidReturnAskSummary({ count: input.paths.length, path: input.path, computer: input.computer, rule: input.rule.words, org: input.rule.org === true }, host().languageOfPerson(input.person));
      const names = input.botIds.map(id => host().store.bot(id)?.name?.trim()).filter(Boolean);
      const prefix = input.botIds.length > 1 && names.length ? names.join(", ") + ": " : "";
      return host().confirmHeldCard({ threadId: input.threadId, botId: input.botId, tool: DESKTOP_WRITE, summary: prefix + summary, toolInput: JSON.stringify(input.paths.length > 1 ? { returnPaths: input.paths } : { path: input.path }), once: true, lidReturn: true, destinationAnswerer: input.person });
    },
    announce(input) {
      if (!threadOpen(input)) return;
      const { store, languageOfPerson, appendDecision, DATA_DIR } = host();
      const bot = store.groupByThread(input.threadId) ? store.bot(input.botId) : undefined;
      const from = bot?.name ? { botId: input.botId, name: bot.name, color: bot.color ?? "" } : undefined;
      const language = languageOfPerson(input.person);
      const lines = bot
        ? (input.report.updateRequired ? [{ text: lidRoomUpdate(language), ok: false }] : [])
        : lidReturnLines(input.report, language);
      for (const line of lines) {
        // The person needs to act even with tool calls hidden. Technical
        // notices are filtered out of the chat (shared/chat-notices.ts).
        if (input.report.updateRequired) {
          const text = line.text.replace(/[\\`*_{}[\]()<>~|]/g, "\\$&");
          store.appendMessage(input.threadId, { ...(from ? { from } : {}), role: "bot", kind: "text", text });
        } else {
          store.appendMessage(input.threadId, { ...(from ? { from } : {}), role: "bot", kind: "activity", tool: { name: line.text, ok: line.ok } });
        }
      }
      // A rule's refusal goes to the decision journal, as it does for a write of an awake computer.
      const botName = store.bot(input.botId)?.name;
      for (const held of input.report.ruled ?? []) {
        if (held.asked) continue;
        appendDecision(DATA_DIR, {
          threadId: input.threadId, requestId: `lid-return-${randomUUID()}`, botId: input.botId, ...(botName ? { botName } : {}),
          tool: DESKTOP_WRITE, summary: `Write ${held.path}`.slice(0, 300), decision: "auto-denied", source: held.own ? "owner-rule-deny" : "custom-rule-deny", rule: held.id,
        });
      }
    },
  };
}
