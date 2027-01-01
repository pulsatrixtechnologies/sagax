import { customRuleNoticeLine } from "@/components/CustomRuleNotice";
import { confinedWords } from "./approval-confined-words";
import { approvalAction, approvalPlain, describeApproval, isTechnicalText, parseToolId, type ApprovalRisk, type ToolHints } from "@/lib/approval-describe";
import { outboundSummary } from "@/lib/approval-summary";
import { activeLocale, t } from "@/lib/i18n";
import { emailSendSummary } from "../../shared/email-draft-send";
import type { LocaleKey } from "@/locales";
import type { OptionCardData } from "@/state/store";
import type { CustomRuleBehavior } from "../../shared/custom-rules.ts";
import type { RulesChangeRequestCardData } from "../../shared/rules-change-request";
import { ruleRequestParts, type RuleRequestCardData } from "../../shared/rule-request";
import { redactSecretsInText } from "../../shared/redact";
import { humanizeToolIds } from "../../shared/tool-display-name";

interface ToolLabels {
  [tool: string]: LocaleKey;
}

/** #4449: the line of a card waiting for an organization admin, by the
 * reason the server gave (shared/wire.ts adminReason). Work on the shared
 * host, or no reason (an older server), keeps the server line. */
export function adminWaitingLine(reason: string | undefined): string {
  if (reason === "other-bot-act") return t("approval.waitingForAdminOtherBot");
  if (reason === "host-tool") return t("approval.waitingForAdminHostTool");
  if (reason === "foreign-tool") return t("approval.waitingForAdminForeignServer");
  return t("approval.waitingForAdmin");
}

/** Whether "Run commands on the organization's server" would answer this
 * admin card: only work on the shared host itself. */
export function adminWaitsOnServerRight(reason: string | undefined): boolean {
  return reason !== "other-bot-act" && reason !== "host-tool" && reason !== "foreign-tool";
}

export function adminWillAnswerLine(adminNames: readonly string[] | undefined): string {
  const names = (adminNames ?? []).map((name) => name.trim()).filter(Boolean);
  return names.length
    ? t("approval.adminWillAnswer", { admins: names.join(", ") })
    : t("approval.adminWillAnswerUnnamed");
}

/** The line a card held by a rule waits on: the rule, named. */
export function heldByRuleLine(card: Pick<OptionCardData, "customRule" | "heldRule">): { label: string; target?: string } | undefined {
  if (card.customRule && (card.customRule.outcome === "held" || card.customRule.outcome === "risk")) {
    return { label: customRuleNoticeLine(card.customRule), target: card.customRule.when ? `« ${humanizeToolIds(card.customRule.when)} »` : undefined };
  }
  if (card.heldRule?.description) return { label: t("customRules.notice.held"), target: `« ${card.heldRule.description} »` };
  return undefined;
}

/** The tool's own name is noise to a human: Bash is "run a command",
 * mcp__perspicax_example_flow__acme_desk__query_schedule is "view the
 * schedule in Acme Desk" (the product the server declared). `input` (the
 * card's JSON arguments) lets a generic tool (acme_desk__write) say what it
 * writes. */
export function toolLabel(tool?: string, input?: string, hints?: ToolHints): string {
  if (!tool) return t("approval.tool.takeAction");
  if (tool === "message_user" || tool === "update_artifact" || tool === "delete_page") return approvalAction(tool, input, hints);
  const nice: ToolLabels = {
    Bash: "approval.tool.runCommand",
    Read: "approval.tool.readFile",
    Write: "approval.tool.writeFile",
    Edit: "approval.tool.editFile",
    WebFetch: "approval.tool.fetchWebPage",
    WebSearch: "approval.tool.searchWeb",
    schedule_routine: "approval.tool.scheduleRoutine",
    manage_routine: "approval.tool.changeRoutine",
    stage_skill: "approval.tool.enableSkill",
    update_skill: "approval.tool.updateSkill",
    update_profile: "approval.tool.updateProfile",
    memory_update: "approval.tool.writeMemory",
    memory_log: "approval.tool.writeMemory",
    memory_record_add: "approval.tool.writeMemory",
    save_team_memory: "approval.tool.writeMemory",
    group_memory_update: "approval.tool.writeMemory",
    rules_update: "approval.tool.changeRules",
    docs_update: "approval.tool.changeDocs",
    rename_thread: "approval.tool.renameConversation",
    add_mcp_server: "approval.tool.installService",
    message_user: "approval.tool.messagePerson",
    message_person: "approval.tool.messagePerson",
    post_to_room: "approval.tool.messagePerson",
    attach_file: "approval.tool.attachFile",
    place_phone_call: "approval.tool.placeCall",
    phone_call_owner: "approval.tool.placeCall",
    propose_rule: "approval.tool.propose_rule",
    // An ACP driver can know the protocol's toolCall kind but not the
    // tool's name, and sends the kind as the card's tool
    // (server/drivers/acp/core.ts). Map each kind to a verb phrase so the
    // card never says "wants to other". The driver calls execute "shell".
    // Its fallback "tool" means the agent sent no kind. The kind "other"
    // is the agent's own generic kind.
    shell: "approval.tool.runCommand",
    edit: "approval.tool.editFile",
    read: "approval.tool.readFile",
    fetch: "approval.tool.fetchWebPage",
    delete: "approval.tool.deleteFile",
    think: "approval.tool.think",
    other: "approval.tool.takeAction",
    tool: "approval.tool.useTool",
  };
  const key = nice[tool];
  if (key) return t(key);
  const { server, name } = parseToolId(tool);
  if (!server) return name.replace(/_/g, " ");
  const described = describeApproval(tool, input, hints);
  const action = described.action ?? name.replace(/_+/g, " ");
  // Sagax's own built-in servers (sagax-environment, sagax-computer) are the
  // bot itself: never "... in Sagax Computer" (shared approvalAction).
  return described.product && !server.startsWith("sagax-") ? t("approval.phrase.inProduct", { action, product: described.product }) : action;
}

/** What the card shows for a plain tool approval (not a proposal): a
 * title, a short summary, a risk chip, and the raw bits for the collapsed
 * technical details. A command or URL stays visible: it is what runs. */
export interface ToolApprovalView {
  senderPicker?: boolean;
  title: string;
  action?: string;
  summary?: string;
  messageStart?: number;
  risk?: ApprovalRisk;
  /** a command, URL or question: readable as is, shown under the title */
  plain?: string;
  server?: string;
  /** the tool's own name for the details (never the ACP kind "other") */
  tool?: string;
  /** arguments for the details (pretty JSON when they are JSON) */
  args?: string;
}

/** What a card writes of a call, waiting or settled, goes through the one mask
 * of shared/redact (#10168). The input is masked before anything reads it, so a
 * shortened line never keeps the start of a secret; a JSON input is also masked
 * string by string, the way its command reads once decoded. Display only: an
 * answer sends none of this back. */
function maskedInput(input: string): string {
  const flat = redactSecretsInText(input);
  let changed = false;
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, walk(item)]));
    if (typeof value !== "string") return value;
    const next = redactSecretsInText(value);
    changed ||= next !== value;
    return next;
  };
  try {
    const walked = walk(JSON.parse(flat));
    return changed ? JSON.stringify(walked, null, 2) : flat;
  } catch {
    return flat; // a command or a sentence as it is
  }
}

export function maskedCard(card: OptionCardData): OptionCardData {
  return {
    ...card,
    ...(card.confinedRequest?.effective && { confinedRequest: { ...card.confinedRequest, effective: maskedInput(card.confinedRequest.effective) } }),
    ...(typeof card.subtitle === "string" ? { subtitle: maskedInput(card.subtitle) } : {}),
    ...(card.toolInput === undefined ? {} : { toolInput: maskedInput(card.toolInput) }),
  };
}

/** The mask's stored shape (shared/redact), matched here so the line can
 * show it in the app's language. */
const REDACTION_MARKER = /«redacted (\d+) chars»/g;

/** Display only (#10607): the stored mask stays «redacted N chars» whatever
 * the language (persisted payloads, the server's own scrub), but the words a
 * settled line shows follow the catalogs. Nothing about what is masked moves. */
export function localizedMasked(text: string): string {
  return text.replace(REDACTION_MARKER, (_match, count: string) => t("approval.line.redactedChars", { count: Number(count) }));
}

export function toolApprovalView(raw: OptionCardData, botName?: string): ToolApprovalView {
  const card = maskedCard(raw);
  const email = card.emailSendRequest;
  // The picker owns From on screen. Other clients still need the complete
  // sentence and the raw arguments on the wire.
  const senderPicker = Boolean(email?.draft.from && email.connector.kind === "bot" && !card.answered);
  if (email && senderPicker) {
    card.subtitle = maskedInput(emailSendSummary({ ...email.draft, from: undefined }, email.connector, activeLocale()));
  }
  const input = card.toolInput ?? card.subtitle;
  // the engine's own `<server>__<tool>` when `tool` is only a kind ("other")
  const tool = card.mcpTool ?? card.tool;
  const described = describeApproval(tool, input, card.toolHints);
  // "Allow Quasar to view the schedule in Acme Desk?" and one plain
  // line: the same generator the server uses for the push
  // (shared/approval-describe.ts), in this app's language.
  const words = approvalPlain({ botName, tool, toolInput: input, detail: card.subtitle, hints: card.toolHints });
  const confined = confinedWords(card, botName);
  const action = confined?.action ?? words.action;
  const technical = isTechnicalText(card.subtitle);
  // the subtitle that only repeats the tool's id (a Grok gateway id,
  // `cursor__user-…___23`) is no command to show (#1931)
  const subtitle = card.subtitle?.trim();
  const shown = technical || !subtitle || subtitle === tool || subtitle === card.mcpTool ? undefined : card.subtitle;
  // A held outbound action reads as what it sends and where, the way the
  // phones show it, not as the slug the bot happened to call.
  const outbound = outboundSummary(card);
  // #2091: a Flow GO's subtitle is already the human line (what is written,
  // where, why) while `toolInput` holds the raw arguments: the line reads
  // under the title and the arguments fold once below, never the same text
  // twice
  const humanSubtitle = shown && card.toolInput !== undefined && card.toolInput !== card.subtitle ? shown : undefined;
  return {
    // 2026-10-20 (after the reference design): one plain line, "Ottoline wants to
    // run a command on your cloud computer", never a question to parse
    ...(senderPicker ? { senderPicker } : {}),
    title: outbound ? outbound.headline : botName?.trim()
      ? t("approval.card.namedWantsTo", { name: botName.trim(), action })
      : t("approval.card.wantsTo", { action }),
    action: outbound?.headline || (action !== tool ? action : undefined),
    messageStart: outbound?.summary ? undefined : confined?.messageStart,
    summary: outbound?.summary || confined?.summary || humanSubtitle || described.summary || (words.line !== shown ? words.line : undefined),
    risk: described.risk,
    plain: humanSubtitle ? undefined : shown,
    server: described.server,
    tool: described.tool ?? tool,
    // #2091: a Flow GO carries its arguments once, in the folded row, even
    // when the guard truncated them past valid JSON
    args: described.argsJson ?? (technical ? card.subtitle : card.toolInput && isTechnicalText(card.toolInput) ? card.toolInput : undefined),
  };
}

/** The rule a card offers, named in the app's language (#10168). The server
 * writes its copy in English on the wire, for the other clients and the
 * decision log; the card reads the catalog, piece by piece. */
const RULE_BEHAVIOR_KEY: Record<CustomRuleBehavior, LocaleKey> = {
  allow: "customRules.behavior.allow",
  ask: "customRules.behavior.ask",
  deny: "customRules.behavior.deny",
};

export function ruleRequestTitle(rule: RuleRequestCardData): string {
  return t(rule.operation.action === "add"
    ? "approval.ruleCard.titleAdd"
    : rule.operation.action === "change" ? "approval.ruleCard.titleChange" : "approval.ruleCard.titleRemove");
}

/** One line per piece of the rule, each whole: nothing is cut before the
 * person confirms what the rule covers (#10168). */
export function ruleRequestLines(rule: RuleRequestCardData): string[] {
  const parts = ruleRequestParts(rule);
  const scope = parts.allBots ? t("approval.ruleCard.everyBot") : parts.scopeBotName;
  const lines = [t("approval.ruleCard.why", { reason: parts.reason })];
  if (parts.action === "change" && parts.beforeWhen && parts.beforeWhen !== parts.sentence) {
    lines.push(t("approval.ruleCard.was", { scope, sentence: parts.beforeWhen }));
  }
  const changed = parts.action === "change" && parts.beforeWhen && parts.beforeWhen !== parts.sentence;
  lines.push(t(changed ? "approval.ruleCard.now" : "approval.ruleCard.when", { scope, sentence: parts.sentence }));
  lines.push(t("approval.ruleCard.itShould", { behavior: t(RULE_BEHAVIOR_KEY[parts.behavior]) }));
  lines.push(parts.action === "remove" ? t("approval.ruleCard.confirmRemove") : t("approval.ruleCard.confirmSave"));
  return lines.map(redactSecretsInText);
}

export function rulesChangeAction(request: RulesChangeRequestCardData): string {
  const words = t(`memberRules.card.${request.action}`, { old: request.oldText ?? "", text: request.text ?? "" });
  return redactSecretsInText(words);
}

export function rulesChangeLines(request: RulesChangeRequestCardData): string[] {
  const name = request.requestedBy === "" || !request.requestedByName ? t("memberRules.card.askerUnknown") : request.requestedByName;
  const lines = [redactSecretsInText(t("approval.askedByBot", { name })), rulesChangeAction(request)];
  if (request.set) lines.push(redactSecretsInText(t("memberRules.card.set", { set: request.set })));
  return lines;
}

export function approvalProposalTitle(card: OptionCardData, name?: string) {
  if (card.rulesChangeRequest) return t("memberRules.card.title");
  if (card.teamSetupRequest) return card.title;
  if (card.ruleRequest) return ruleRequestTitle(card.ruleRequest);
  const profile = card.profileRequest;
  if (profile) return profile.targetBotId === profile.botId
    ? t("approval.card.profileWantsToOwn", { name: name ?? t("approval.someone") })
    : t("approval.card.profileWantsToOther", { name: name ?? t("approval.someone"), target: profile.targetName });
  const tool = card.routineRequest
    ? card.routineRequest.operation.action === "create" ? "schedule_routine" : "manage_routine"
    : card.skillRequest
      ? card.skillRequest.action === "update" ? "update_skill" : "stage_skill"
      : card.ruleRequest ? "propose_rule" : card.tool;
  const action = toolLabel(tool);
  return name ? t("approval.card.namedWantsTo", { name, action }) : t("approval.card.wantsTo", { action });
}
