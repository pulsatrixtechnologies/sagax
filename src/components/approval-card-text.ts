// The words an approval card reads in, apart from the card components
// (#6963). PendingApproval.tsx, InlineApproval.tsx and the inline branch of
// ApprovalCard all read these while the card imports the pending box, so the
// import graph closed a cycle (ApprovalCard -> InlineApproval ->
// PendingApproval -> ApprovalCard) that the madge ratchet counts. The words
// sit below the components and no import goes round; ApprovalCard.tsx
// re-exports them, so no caller changes. Same shape as shared/widget-node.ts,
// which broke the shared/ cycle the same way.
import type { OptionCardData } from "@/state/store";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { approvalPlain, describeApproval, isTechnicalText, parseToolId, type ApprovalRisk, type ToolHints } from "@/lib/approval-describe";
import { outboundSummary } from "@/lib/approval-summary";
import { customRuleNoticeLine } from "@/components/CustomRuleNotice";
import { humanizeToolIds } from "../../shared/tool-display-name";

interface ToolLabels {
  [tool: string]: LocaleKey;
}

const ROUTINE_SETTLED_LABEL = {
  create: "approval.status.routineScheduled",
  update: "approval.status.routineUpdated",
  pause: "approval.status.routinePaused",
  resume: "approval.status.routineResumed",
  run_now: "approval.status.routineRunQueued",
  delete: "approval.status.routineDeleted",
} as const;

const SKILL_SETTLED_LABEL = {
  create: "approval.status.skillEnabled",
  update: "approval.status.skillUpdated",
} as const;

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

export function approvalCardOutcome(card: OptionCardData): string | undefined {
  if (card.expired === true) return t("approval.status.expired");
  // #3471: skipped is not a refusal: nothing ran, and it says so
  if (card.skipped === true) return t("approval.status.skipped");
  if (!card.answered) return undefined;
  if (card.undone === true) return t("approval.status.undone");
  const isProposal = Boolean(card.routineRequest || card.skillRequest || card.profileRequest || card.modelRequest || card.ruleRequest || card.teamSetupRequest);
  if (card.answered !== "allow") return card.teamSetupRequest?.suggestion ? t("approval.status.notNow") : isProposal ? t("approval.status.cancelled") : t("approval.status.denied");
  if (card.teamSetupRequest) return card.teamSetupRequest.deletion ? "Bot deleted" : card.teamSetupRequest.pluginImport ? t("approval.status.teamImported") : "Team setup applied";
  const routineAction = card.routineRequest?.operation.action;
  if (routineAction === "rotate_webhook_key") return t("approval.status.routineUpdated");
  if (routineAction) return t(ROUTINE_SETTLED_LABEL[routineAction]);
  const skillAction = card.skillRequest?.action;
  if (skillAction) return t(SKILL_SETTLED_LABEL[skillAction]);
  if (card.profileRequest) return t("approval.status.profileUpdated");
  if (card.modelRequest) return t("approval.status.modelChanged");
  if (card.ruleRequest) {
    return card.ruleRequest.operation.action === "remove"
      ? t("approval.status.ruleRemoved")
      : t("approval.status.ruleUpdated");
  }
  if (card.routineRequest) return t("approval.status.routineConfirmed");
  if (card.skillRequest) return t("approval.status.skillConfirmed");
  return t("approval.status.allowed");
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
    propose_rule: "approval.tool.propose_rule",
    // An ACP driver can know the protocol's toolCall kind but not the
    // tool's name, and sends the kind as the card's tool
    // (server/drivers/acp/core.ts). Kinds are not verb phrases —
    // "wants to other" reads as broken — so map every kind it can send
    // to a real phrase. "shell" is its name for execute; "tool" is its
    // fallback when an agent sends no kind at all — an unclassified call,
    // so it reads differently from "other", the agent's own generic kind.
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
  title: string;
  action?: string;
  summary?: string;
  risk?: ApprovalRisk;
  /** a command, URL or question: readable as is, shown under the title */
  plain?: string;
  server?: string;
  /** the tool's own name for the details (never the ACP kind "other") */
  tool?: string;
  /** arguments for the details (pretty JSON when they are JSON) */
  args?: string;
}

export function toolApprovalView(card: OptionCardData, botName?: string): ToolApprovalView {
  const input = card.toolInput ?? card.subtitle;
  // the engine's own `<server>__<tool>` when `tool` is only a kind ("other")
  const tool = card.mcpTool ?? card.tool;
  const described = describeApproval(tool, input, card.toolHints);
  // "Allow Quasar to view the schedule in Acme Desk?" and one plain
  // line: the same generator the server uses for the push
  // (shared/approval-describe.ts), in this app's language.
  const words = approvalPlain({ botName, tool, toolInput: input, detail: card.subtitle, hints: card.toolHints });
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
    title: outbound ? outbound.headline : botName?.trim()
      ? t("approval.card.namedWantsTo", { name: botName.trim(), action: words.action })
      : t("approval.card.wantsTo", { action: words.action }),
    action: outbound?.headline || (words.action !== tool ? words.action : undefined),
    summary: outbound?.summary || humanSubtitle || described.summary || (words.line !== shown ? words.line : undefined),
    risk: described.risk,
    plain: humanSubtitle ? undefined : shown,
    server: described.server,
    tool: described.tool ?? tool,
    // #2091: a Flow GO carries its arguments once, in the folded row, even
    // when the guard truncated them past valid JSON
    args: described.argsJson ?? (technical ? card.subtitle : card.toolInput && isTechnicalText(card.toolInput) ? card.toolInput : undefined),
  };
}

export function approvalProposalTitle(card: OptionCardData, name?: string) {
  if (card.teamSetupRequest || (card.ruleRequest && card.title)) return card.title;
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
