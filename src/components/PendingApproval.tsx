// Pending approval, ported from the upstream pattern: an approval does
// not sit in the transcript waiting to be noticed — it takes over the
// composer. The prompt is disabled, a strip above it says exactly what
// is being asked, and the send row is replaced by the decisions.
//
// Faithful details worth keeping: one at a time with an "n of N" counter,
// the detail printed raw in a monospace block that is NEVER truncated
// (it scrolls instead), and the buttons ordered least-destructive-last so
// the primary action sits under your thumb.
import { memo, useState, type ReactNode } from "react";
import { Bot as BotIcon, ChevronDown, ChevronLeft, ChevronRight, GitFork } from "lucide-react";
import type { Bot } from "@/state/store";
import { ApprovalAnswers, useEmailSender } from "./EmailApproval";
import { useStoreDispatch } from "@/state/store-selector";
import { approvalSurfaceKey, reopenApproval, reserveApproval, settleApproval } from "@/lib/approval-visibility";
import { cn } from "@/lib/cn";
import { t, tFromServer } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { ProposalBody } from "@/components/ProposalBody";
import { redactSecretsInText } from "../../shared/redact";
import { answersRefOf, answerWhenCounted, reviewPrintOf, useRequestReview, useWholeTextRef, wholeTextShown } from "@/lib/request-review";
import {
  adminWaitingLine,
  adminWaitsOnServerRight,
  adminWillAnswerLine,
  approvalProposalTitle,
  heldByRuleLine,
  toolApprovalView,
  toolLabel,
} from "./approval-card-display";
import { ApprovalFacts, approvalFacts, ReturnPaths, returnPathsOf } from "./ApprovalFacts";
import { ExpandableText } from "./ExpandableText";
import { ApprovalHeading, ApprovalLineHead, TechnicalDetails } from "./ApprovalParts";
import { describeApproval, isTechnicalText } from "@/lib/approval-describe";
import { reviewedSkillSha256 } from "../../shared/skill-request";
import { useOwnerOrAdmin } from "@/lib/use-owner-or-admin";
import { useOrgApprovalPolicy } from "@/lib/org-approval-policy";
import { usePerspicaxOrg } from "@/lib/perspicax-org";
import { perspicaxConsoleUrl } from "./PerspicaxOrgSettings";
import { CustomRuleNoticeLine, riskList } from "./CustomRuleNotice";
import { recipientKeysForSendCard } from "../../shared/send-card-recipients";
import { DENIED_BY_THE_USER } from "../../shared/refused-call-notes";
import { AlwaysAllowCandidate, AlwaysAllowRecipients } from "./PendingApproval.tsx-parts/AlwaysAllowRules";
import { KeepsNoRule } from "./PendingApproval.tsx-parts/KeepsNoRule";
import { ASK_CHIP, ASK_CHIP_IDLE, ASK_CHIP_WRAP, ASK_PRIMARY_BUTTON, CardCloseButton, returnFocusToComposer } from "./AskCard";
import { CardRecordRefs, CardRecordText, CardRecordWords } from "./CardRecordText";
import type { Pending } from "./pending-approvals";

export { pendingApprovals, type Pending } from "./pending-approvals";

interface ApprovalLabels {
  [tool: string]: LocaleKey;
}

/** The persisted payload is the authoritative marker. Tool names are
 * provider-authored display strings and can collide with ours. */
const HELD_SILENT = new Set(["approval.held.native", "approval.held.gate"]);

export function isRoutineApproval(pending: Pending): boolean {
  return Boolean(pending.message.card?.routineRequest);
}

export function isSkillApproval(pending: Pending): boolean {
  return Boolean(pending.message.card?.skillRequest);
}

export function isProfileApproval(pending: Pending): boolean {
  return Boolean(pending.message.card?.profileRequest);
}

export function isRuleApproval(pending: Pending): boolean {
  return Boolean(pending.message.card?.ruleRequest || pending.message.card?.rulesChangeRequest);
}

/** Routine cards can carry every instruction the user asked for (up to
 * 20,000 characters). Calls should announce the concise, visible title and
 * let the user review those details on screen instead of reading them all. */
export function spokenApprovalPrompt(pending: Pending, requester: string): string {
  if (pending.message.card?.teamSetupRequest) return `${requester}: ${pending.message.card.title} Review the details and choose ${pending.message.card.options[0]} or ${pending.message.card.options[1] ?? "Cancel"}.`;
  const isRoutineRequest = isRoutineApproval(pending);
  const isSkillRequest = isSkillApproval(pending);
  const isProfileRequest = isProfileApproval(pending);
  const isRuleRequest = isRuleApproval(pending);
  if (isSkillRequest) {
    const batch = pending.message.card?.skillRequest?.batch;
    if (batch?.length) return `${requester}: ${t("approval.skillBatch.title")} (${batch.map(item => item.name).join(", ")}). ${t("approval.action.confirm")}?`;
    const updating = pending.message.card?.skillRequest?.action === "update";
    const title = pending.message.card?.title.trim() || t(
      updating ? "approval.voice.defaultUpdateSkill" : "approval.voice.defaultEnableSkill",
    );
    return t("approval.voice.skill", {
      requester,
      title: `${title}${/[.!?]$/.test(title) ? "" : "."}`,
      action: t(updating ? "approval.voice.actionUpdate" : "approval.voice.actionEnable"),
    });
  }
  if (isProfileRequest) {
    // pending.detail is the full subtitle — the whole diff for a soul
    // change. Speak the card's concise title instead, the same way the
    // routine/skill branches do, and let the user read the diff on screen.
    const title = pending.message.card?.title.trim() || t("approval.voice.defaultUpdateProfile");
    return t("approval.voice.profile", { requester, title });
  }
  if (isRuleRequest) {
    const title = pending.message.card?.title.trim() || t("approval.voice.defaultUpdateRule");
    return t("approval.voice.rule", { requester, title });
  }
  if (!isRoutineRequest) {
    // pending.tool can be an ACP toolCall kind rather than a tool name —
    // speak the same verb phrase the card header shows, so voice never
    // reads "wants to other".
    // Raw JSON arguments are not read aloud: the plain summary is.
    const card = pending.message.card;
    const input = card?.toolInput ?? pending.detail;
    const tool = toolLabel(card?.mcpTool ?? pending.tool, input, card?.toolHints);
    const detail = isTechnicalText(pending.detail) || (card?.mcpTool && pending.detail?.trim() === card.mcpTool)
      ? describeApproval(card?.mcpTool ?? pending.tool, input, card?.toolHints).summary
      : pending.detail;
    // asked as a question with its two options; the spoken answer must pick
    // one (src/lib/voice-mode/answers.ts). Always allow is never offered by
    // voice: it widens a grant and stays a tap on the card.
    return detail?.trim()
      ? t("approval.voice.commandAsk", { requester, tool, detail })
      : t("approval.voice.commandNoDetailAsk", { requester, tool });
  }
  const title = pending.message.card?.title.trim() || t("approval.voice.defaultConfirmRoutine");
  return t("approval.voice.routine", {
    requester,
    title: `${title}${/[.!?]$/.test(title) ? "" : "."}`,
  });
}

function label(pending: Pending): string {
  if (pending.message.card?.rulesChangeRequest) return approvalProposalTitle(pending.message.card);
  if (pending.message.card?.teamSetupRequest) return pending.message.card.title;
  if (isSkillApproval(pending)) {
    return pending.message.card?.skillRequest?.action === "update"
      ? t("approval.label.updateSkill")
      : t("approval.label.enableSkill");
  }
  if (isProfileApproval(pending)) {
    return t("approval.label.confirmProfileChange");
  }
  if (isRuleApproval(pending)) {
    return t("approval.label.confirmRuleChange");
  }
  if (isRoutineApproval(pending)) {
    return pending.message.card?.routineRequest?.operation.action === "create"
      ? t("approval.label.confirmRoutine")
      : t("approval.label.confirmRoutineChange");
  }
  const nice: ApprovalLabels = {
    Bash: "approval.label.commandRequested",
    shell: "approval.label.commandRequested",
    Read: "approval.label.fileReadRequested",
    Write: "approval.label.fileChangeRequested",
    Edit: "approval.label.fileChangeRequested",
    edit: "approval.label.fileChangeRequested",
  };
  const key = nice[pending.tool];
  return key ? t(key) : t("approval.label.requested");
}

/** The pending tool approvals that only read data: the stepper's "Allow
 * all" covers these and nothing else (never a proposal, a write, or a
 * command waiting for an organization admin). */
export function readOnlyApprovals(approvals: Pending[]): Pending[] {
  return approvals.filter((pending) => {
    const card = pending.message.card;
    if (!card || card.adminApproval) return false;
    if (card.routineRequest || card.skillRequest || card.profileRequest || isRuleApproval(pending) || card.teamSetupRequest || card.questionRequest || card.terminalRequest || card.meetingRequest || card.phoneCallConsent) return false;
    return describeApproval(card.mcpTool ?? pending.tool, card.toolInput ?? card.subtitle, card.toolHints).risk === "read";
  });
}

/** Which of several pending approvals is on screen: the one picked by id,
 * else the oldest. Following the id (not a number) keeps the same request
 * in view when another one is answered and leaves the list. */
function stepperKey(pending: Pending): string {
  return pending.threadId === undefined ? pending.requestId : JSON.stringify([pending.threadId, pending.requestId]);
}

export function stepperIndex(approvals: Pending[], requestId: string | undefined): number {
  const at = requestId ? approvals.findIndex((pending) => stepperKey(pending) === requestId) : -1;
  return at >= 0 ? at : 0;
}

export function Stepper({ index, count, onPrevious, onNext }: { index: number; count: number; onPrevious?: () => void; onNext?: () => void }) {
  const button = "flex size-6 items-center justify-center rounded-full text-ink-secondary hover:bg-control hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent";
  return (
    <div className="flex items-center gap-0.5" data-approval-stepper="">
      <button type="button" onClick={onPrevious} disabled={!onPrevious || index === 0} aria-label={t("approval.stepper.previous")} className={button}>
        <ChevronLeft size={14} aria-hidden="true" />
      </button>
      <span className="min-w-[3.5em] text-center text-[12px] tabular-nums text-ink-secondary" aria-live="polite">
        {t("approval.position", { index: index + 1, count })}
      </span>
      <button type="button" onClick={onNext} disabled={!onNext || index >= count - 1} aria-label={t("approval.stepper.next")} className={button}>
        <ChevronRight size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

/** Whether a summary line only repeats `whole`: the same words, or their
 * start cut short with an ellipsis. */
function saysAgain(summary: string, whole: string | undefined): boolean {
  if (!whole) return false;
  const flat = (text: string) => redactSecretsInText(text).replace(/\s+/g, " ").trim();
  const line = flat(summary);
  return line === flat(whole) || (line.endsWith("\u2026") && flat(whole).startsWith(line.slice(0, -1).trimEnd()));
}

export const PendingApprovalPanel = memo(function PendingApprovalPanel({
  pending,
  count,
  index,
  bot,
  onPrevious,
  onNext,
  allowAllReadOnly,
  controls,
  askerName,
  inline = false,
  floating = false,
  messageFold,
  hostNamesAsker = false,
  line,
  threadId,
}: {
  pending: Pending;
  /** the conversation that holds the card: an email's sender is changed there */
  threadId?: string;
  count: number;
  index: number;
  /** who asks, for the "Name wants to" title */
  bot?: Pick<Bot, "id" | "name" | "allowedRecipients">;
  inline?: boolean;
  floating?: boolean;
  messageFold?: { expanded: boolean; onToggle: (open: boolean) => void; lines: 2 | 4 };
  onPrevious?: () => void;
  onNext?: () => void;
  /** several read-only requests wait: allow them all at once */
  allowAllReadOnly?: { count: number; onAllow: () => void };
  /** the host card's own controls on the title row (the pinned card's jump,
   * stepper and fold), so the card keeps one row on top, never a header bar */
  controls?: ReactNode;
  /** who waits, when the host knows it better than `bot` (a room's pinned
   * card names the member bot that asks); the card says it whenever its
   * title does not */
  askerName?: string;
  /** the host already names who asks on its own row (the Inbox tray's card):
   * the card says it only when another bot asked */
  hostNamesAsker?: boolean;
  /** draw one compact line instead of the card (#9889) */
  line?: { onJump: () => void };
  /** The active locale. Not read here: it is the memo key, the same way the
   * transcript takes one. Every line in this panel comes from the catalog,
   * and nothing else about a pending approval changes with the language. */
  locale?: string;
}) {
  // Held note (issue #426): one quiet line. The provider's own note and the
  // routine gate's say nothing the title does not, so they are never shown;
  // the others (outbound, sandbox, safety, undelivered, the person's own
  // rule) say why this waits.
  const heldNote = pending.heldCode && HELD_SILENT.has(pending.heldCode) ? undefined : tFromServer(pending.heldCode, pending.held);
  const card = pending.message.card;
  // the words a yes covers are watched wherever this card writes them (lib/request-review.ts)
  const wholeRef = useWholeTextRef(pending.message);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const proposal = isSkillApproval(pending) || isRoutineApproval(pending) || isProfileApproval(pending) || isRuleApproval(pending) || Boolean(card?.teamSetupRequest);
  // #4451: an organization approval in an admin's chat is named by the
  // member's bot and the person it is for ("Nimbus for Erin wants to ...")
  const relayAsk = card?.approvalOrigin?.admin ? pending.message.relayAsk : undefined;
  const titleName = relayAsk?.by?.trim() && relayAsk.for?.trim()
    ? t("chat.relayVia.botForPerson", { bot: relayAsk.by.trim(), person: relayAsk.for.trim() })
    : relayAsk?.by?.trim() || bot?.name;
  const view = !proposal && card ? toolApprovalView(card, inline && !card.confinedRequest ? undefined : titleName ?? askerName) : undefined;
  const paths = card?.tool === "mcp__sagax-desktop__write_file" ? returnPathsOf(view) : undefined;
  const { control: sender } = useEmailSender(pending, pending.threadId ?? threadId, bot);
  const files = paths && <ReturnPaths paths={paths} floating={floating} />;
  // #3414: the bot is named once, in the title. A background conversation's
  // card (another bot, a proactive wake) says who asked only when that is
  // not the bot the title already names. An empty askedBy (a conversation an
  // unnamed bot opened) always says so: the approval started without the
  // person, whichever bot the title names.
  const askedByLine = pending.askedBy === undefined
    ? undefined
    : pending.askedBy
      ? pending.askedBy.trim() === bot?.name?.trim() || (relayAsk && view?.title.includes(pending.askedBy.trim())) ? undefined : t("approval.askedByBot", { name: pending.askedBy })
      : t("approval.askedByOtherBot");
  // A proposal's title ("Enable this learned skill") and a tool title built
  // without a bot name never say who asks: one quiet line does, so a card
  // over a room's composer still names the bot it waits on.
  const inlineAction = view?.action;
  const batch = card?.skillRequest?.batch;
  const title = batch?.length
    ? t("approval.skillBatch.title")
    : !view
      ? inline && proposal && card ? approvalProposalTitle(card, titleName ?? askerName) : label(pending)
      : !inline ? view.title
        : inlineAction ? inlineAction[0]!.toLocaleUpperCase() + inlineAction.slice(1) : t("approval.aria.pending");
  const identity = inline && !hostNamesAsker ? titleName ?? askerName ?? pending.askedBy : undefined;
  // an organization approval's asker is the member's bot the title names,
  // never the admin's own bot whose chat holds the card
  const asker = relayAsk?.by?.trim() || askerName?.trim() || bot?.name?.trim();
  const askerLine = !hostNamesAsker && !askedByLine && asker && !title.includes(asker) ? t("approval.askedByBot", { name: asker }) : undefined;
  const whoLine = identity ? undefined : askedByLine ?? askerLine;
  // never truncated: long commands wrap and scroll
  const visibleText = proposal ? pending.detail : pending.commandAllowlist ? redactSecretsInText(pending.commandAllowlist.command) : view?.plain;
  // the command that runs, on its own line when the summary does not say it
  const heldRule = inline && !card?.customRule && card?.heldRule ? heldByRuleLine(card) : undefined;
  const commandLine = !proposal && visibleText && visibleText.trim() !== view?.summary?.trim() ? visibleText : undefined;
  // the summary line is dropped where what it says is written whole under it
  const written = !view?.summary ? []
    : inline ? [commandLine, ...approvalFacts(view, commandLine).map(([, value]) => value)]
    : detailsOpen ? [visibleText] : [];
  const summary = written.some((whole) => saysAgain(view!.summary!, whole)) ? undefined : view?.summary;
  const skillName = inline && card?.skillRequest && !batch?.length && <div className="break-words text-[13px] font-medium">{card.skillRequest.name}</div>;
  // #2946: a short summary in the interface font; the complete text and a
  // skill's SKILL.md behind one disclosure. The line draws the same one.
  const proposalBody = proposal && (
    <ProposalBody
      key={stepperKey(pending)}
      text={visibleText}
      skillRequest={card?.skillRequest}
      reviewPrint={reviewPrintOf(card)}
      startsOpen={card?.wholeText !== undefined}
      ruleRequest={card?.ruleRequest}
      rulesChangeRequest={card?.rulesChangeRequest}
      ariaLabel={
        isSkillApproval(pending)
          ? t("approval.aria.reviewSkill")
          : isRoutineApproval(pending)
            ? t("approval.aria.reviewRoutine")
            : isProfileApproval(pending)
              ? t("approval.aria.reviewProfile")
              : isRuleApproval(pending)
                ? t(card?.rulesChangeRequest ? "memberRules.card.title" : "approval.aria.reviewRule")
              : t("approval.aria.reviewDetails")
      }
    />
  );
  if (line) {
    return (
      <CardRecordWords copies={card?.recordTexts}>
        <div ref={wholeRef} role="region" aria-label={t("approval.aria.pending")}>
          <ApprovalLineHead
            title={<span aria-live="polite"><CardRecordText text={title} /></span>}
            who={identity && !title.includes(identity) ? identity : undefined}
            summary={summary}
            risk={view?.risk}
            command={commandLine}
            tool={view ? view.tool ?? pending.tool : undefined}
            facts={view && !paths ? approvalFacts(view, commandLine) : []}
            sender={sender}
            aside={controls}
            onJump={line.onJump}
            notes={<>
              {files}
              {skillName}
              {proposalBody}
              {whoLine && <div>{whoLine}</div>}
              {pending.parallelTitle && <div data-approval-parallel={pending.threadId}>{t("approval.parallelTask", { title: pending.parallelTitle })}</div>}
              {heldRule && <div data-held-by-rule="">{heldRule.label} {heldRule.target}</div>}
              {heldNote && <div data-approval-held>{heldNote}</div>}
              {card?.reviewing && !card.answered && <div data-auto-review="pending">{t("customRules.notice.reviewing")}</div>}
              {card?.customRule && <CustomRuleNoticeLine notice={card.customRule} botId={bot?.id} />}
              {/* the server and the arguments, one press away as on the card */}
              {view && (view.args || view.server) && <TechnicalDetails key={stepperKey(pending)} tool={view.tool ?? pending.tool} server={view.server} args={view.args} />}
            </>}
          />
        </div>
      </CardRecordWords>
    );
  }
  return (
    <CardRecordWords copies={card?.recordTexts}>
    <div
      ref={wholeRef}
      role="region"
      aria-label={
        isSkillApproval(pending)
          ? t("approval.aria.pendingSkill")
          : isRoutineApproval(pending)
            ? t("approval.aria.pendingRoutine")
            : isProfileApproval(pending)
              ? t("approval.aria.pendingProfile")
              : isRuleApproval(pending)
                ? t(card?.rulesChangeRequest ? "memberRules.card.title" : "approval.aria.pendingRule")
              : t("approval.aria.pending")
      }
      className="px-4 pt-3"
    >
      {identity && <div className="mb-1 break-words ps-[23px] text-[12px] text-ink-secondary">{identity}</div>}
      <ApprovalHeading
        title={<span aria-live="polite"><CardRecordText text={title} /></span>}
        summary={summary}
        summaryContent={inline && summary && view?.messageStart !== undefined ? <>
          {summary.slice(0, view.messageStart)}
          <div data-confined-message="">
            <ExpandableText quoted key={summary} {...messageFold} text={summary.slice(view.messageStart)} moreLabel={t("approval.confined.readMessage")} />
          </div>
        </> : undefined}
        risk={view?.risk}
        context={commandLine || whoLine || pending.parallelTitle ? (
          <div className="mt-0.5 flex min-w-0 flex-col text-[12px] leading-5 text-ink-tertiary">
            {/* what runs stays readable on the card (deciding on it never
                takes a click); the whole of it and the arguments fold below */}
            {commandLine && (
              <code className={cn("min-w-0 font-mono text-[12px] text-ink-secondary", inline ? "whitespace-pre-wrap break-all" : "truncate")} title={commandLine} data-approval-command="">{inline ? commandLine : commandLine.replace(/\s+/g, " ")}</code>
            )}
            {/* M-20261210-001: what runs is shown whole; a record it names is a chip beside it */}
            {commandLine && <CardRecordRefs text={commandLine} className="flex flex-wrap items-center gap-1" />}
            {whoLine && (
              <span className="flex min-w-0 items-center gap-1.5" data-approval-asked-by={askedByLine ? pending.threadId : undefined} data-approval-asker={askerLine ? "" : undefined}>
                <BotIcon size={12} aria-hidden="true" className="shrink-0" />
                <span className="truncate">{whoLine}</span>
              </span>
            )}
            {pending.parallelTitle && (
              <span className="flex min-w-0 items-center gap-1.5" data-approval-parallel={pending.threadId}>
                <GitFork size={12} aria-hidden="true" className="shrink-0" />
                <span className="truncate">{t("approval.parallelTask", { title: pending.parallelTitle })}</span>
              </span>
            )}
          </div>
        ) : undefined}
        aside={count > 1 || controls ? (
          <>
            {count > 1 && (
              <div className="flex flex-col items-end gap-0.5">
                <Stepper index={index} count={count} onPrevious={onPrevious} onNext={onNext} />
                {allowAllReadOnly && allowAllReadOnly.count > 1 && (
                  <button
                    type="button"
                    onClick={allowAllReadOnly.onAllow}
                    title={t("approval.action.allowAllReadOnlyHint")}
                    className="rounded-md px-1 text-[12px] font-medium text-accent hover:underline"
                  >
                    {t("approval.action.allowAllReadOnly", { count: allowAllReadOnly.count })}
                  </button>
                )}
              </div>
            )}
            {controls}
          </>
        ) : undefined}
      />
      {files}
      {inline && view && !paths && <ApprovalFacts view={view} tool={pending.tool} shownText={commandLine} sender={sender} />}
      {!inline && sender && <div className="ms-[23px] mt-1.5 flex min-w-0 items-center gap-2 text-[13px] text-ink-secondary"><span>{t("rich.email.from")}</span>{sender}</div>}
      {!inline && !proposal && (visibleText || view?.args || pending.tool) && (
        // #3414: the raw detail (the command, the arguments) stays behind
        // one quiet, folded "Details", the way the chat's step rows open
        <div className="ms-[23px] mt-1" data-approval-preview={detailsOpen ? "open" : "closed"}>
          <button
            type="button"
            aria-expanded={detailsOpen}
            aria-label={t("approval.aria.reviewDetails")}
            onClick={() => setDetailsOpen((open) => !open)}
            className="-ms-1 inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-[12px] text-ink-secondary hover:text-ink"
          >
            <ChevronDown size={13} aria-hidden="true" className={cn("shrink-0 transition-transform", detailsOpen ? "rotate-0" : "-rotate-90")} />
            <span>{t("approval.details.more")}</span>
          </button>
          {detailsOpen && (
            <>
              {visibleText && (
                <pre
                  tabIndex={0}
                  aria-label={t("approval.aria.reviewDetails")}
                  className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-inset px-3 py-2 font-mono text-[12px] leading-relaxed text-ink"
                >
                  {visibleText}
                </pre>
              )}
              {view && (view.args || pending.tool) && (
                <TechnicalDetails key={stepperKey(pending)} tool={view.tool ?? pending.tool} server={view.server} args={view.args} argsLabel={t("approval.aria.reviewDetails")} defaultOpen />
              )}
            </>
          )}
        </div>
      )}
      {skillName && <div className="ms-[23px] mt-1">{skillName}</div>}
      {proposalBody}
      {heldRule && <div data-held-by-rule="" className="mt-2 text-[12px] text-ink-secondary">{heldRule.label} {heldRule.target}</div>}
      {heldNote && <div className="mt-2 text-[12px] text-ink-secondary" data-approval-held>{heldNote}</div>}
      {card?.reviewing && !card.answered && (
        <div data-auto-review="pending" className="mt-2 text-[12.5px] text-ink-secondary">{t("customRules.notice.reviewing")}</div>
      )}
      {card?.customRule && <CustomRuleNoticeLine notice={card.customRule} botId={bot?.id} />}
    </div>
    </CardRecordWords>
  );
});

/** The only card without Always allow: the organization's Refuse / Ask
 * first rule, decided in Perspicax (server/rules/custom-rules-org.ts). It
 * says so in plain words, with the way to where that was decided (#2091). */
function OrgAlwaysAllowOff() {
  const orgIssuer = usePerspicaxOrg()?.org.identity.issuer ?? "";
  return (
    <span className="text-[11.5px] text-ink-tertiary" data-org-always-allow-off="">
      {t("approval.orgOnce")}
      {orgIssuer ? <>{" "}<a href={perspicaxConsoleUrl(orgIssuer)} target="_blank" rel="noreferrer noopener" data-perspicax-link="approvals" className="font-medium text-accent-text hover:underline">Perspicax</a></> : null}
    </span>
  );
}

function focusTeamSetupDismiss(button: HTMLButtonElement | null) {
  button?.focus();
}

/** An answer whose words may take a second line, on a narrow screen with large text. */
const WRAPS = "h-auto min-h-7 shrink whitespace-normal py-1 text-center";

export function PendingApprovalActions({
  pending,
  threadId,
  bot,
  onCancelTurn,
  variant = "composer",
  canRemember = true,
  active = true,
  allowFirst = false,
  needsDetail,
  onDecided,
  onDecideFailed,
  ruleDecision,
  answerAddress,
}: {
  pending: Pending;
  threadId: string;
  /** who asked — "always allow" is remembered against them */
  bot?: Pick<Bot, "id" | "name" | "allowedRecipients">;
  onCancelTurn: () => void;
  variant?: "composer" | "inline";
  canRemember?: boolean;
  active?: boolean;
  /** phone-width floating card (#10228): Allow once shown first */
  allowFirst?: boolean;
  needsDetail?: () => boolean;
  /** told once an answer was sent (the Inbox tray shows what follows) */
  /** `ruleKept`: what becomes of "Always allow" on a card whose yes covers its words (D-20261226-002) */
  onDecided?: (behavior: "allow" | "deny", ruleKept?: boolean) => boolean | void;
  /** the server refused that answer (a 403, a 409): undo what onDecided showed */
  onDecideFailed?: () => void;
  answerAddress?: { threadId: string; requestId: string };
  ruleDecision?: { reserve: () => boolean; settle: () => void; release: () => void };
}) {
  const dispatch = useStoreDispatch();
  const ownerOrAdmin = useOwnerOrAdmin();
  // a click with no pointer (Enter, Space, assistive tech) has no count; set
  // at the click, read by the answer it sends (no hook: a plain value)
  const click = { byKeyboard: false };
  // 2026-10-21: the organization may keep every approval to one card
  // (server/rules/custom-rules-org.ts): no Always allow, and the card says
  // why in plain words, with the way to Perspicax where that was decided
  // (#2091: the only card without Always allow is this organization one)
  const orgPolicy = useOrgApprovalPolicy();
  const isRoutineRequest = isRoutineApproval(pending);
  const isSkillRequest = isSkillApproval(pending);
  const isProfileRequest = isProfileApproval(pending);
  const isRuleRequest = isRuleApproval(pending);
  const isTeamSetup = Boolean(pending.message.card?.teamSetupRequest);
  const isSuggestion = Boolean(pending.message.card?.teamSetupRequest?.suggestion);
  const durableRequest = isRoutineRequest || isSkillRequest || isProfileRequest || isRuleRequest || isTeamSetup;
  // 2026-10-14: the owner's own rule this card can remember (Always allow /
  // Always deny), which replaces the older per-bot grants on the card.
  // 2026-10-19 ("Toujours permettre" on every card): an admin's card
  // offers it too, to the admin who answers it (Always allow only).
  const ownerRule = pending.message.card?.ownerRule;
  // M-20261224-016: a request that came by email has three answers: once, always
  // for this very request (ownerRule), always for this tool by email
  const toolRule = pending.message.card?.ownerRuleTool;
  const savedRule = (ruleScope?: "folder" | "tool") => (ruleScope === "tool" ? toolRule : ownerRule);
  // 2026-10-20 : the card offers Deny, Always allow and Allow once
  // only; Always deny and the detailed editor live in Settings > Security.
  const canRememberCommand = ownerOrAdmin === true && !durableRequest && !ownerRule && !toolRule && !pending.allowKey && Boolean(pending.commandAllowlist);
  // [D-20261221-130] a routine that will use the bot's saved logins is
  // confirmed only once its whole request was on screen
  const reviewPrint = reviewPrintOf(pending.message.card);
  const review = useRequestReview(reviewPrint);
  // the answers are drawn beside the card's words: reaching them wakes the watch of those words too
  const answersRef = answersRefOf(pending.message);
  const unread = Boolean(review && !(review.open && review.seen));
  const reviewedSha256 = pending.message.card?.skillRequest
    ? reviewedSkillSha256(pending.message.card.skillRequest)
    : unread ? undefined : reviewPrint;
  // "Toujours permettre ceci": a custom rule in the person's words, saved
  // from this card, then this request allowed (2026-10-16)
  const candidate = !durableRequest && !pending.message.card?.adminApproval ? pending.message.card?.customRuleCandidate : undefined;
  const whole = pending.message.card?.wholeText;
  /** Whether "Always allow" keeps its rule, on a card whose yes covers its words: for its receipt, as the server notes it. */
  const keeps = (rule?: "allow" | "deny") => (rule === "allow" && whole !== undefined ? wholeTextShown(pending.message) : undefined);
  const sendDecision = (behavior: "allow" | "deny", always = false, rememberCommand = false, rule?: "allow" | "deny", ruleScope?: "folder" | "tool") => {
    const where = answerAddress?.threadId ?? pending.threadId ?? threadId;
    const requestId = answerAddress?.requestId ?? pending.message.card?.approvalOrigin?.requestId ?? pending.requestId;
    // a card whose yes covers its words: the answer says it showed them only once all of them were in view, a card
    // read whole first once it was (lib/request-review.ts wholeTextShown); else it is taken once and no "always" is
    // kept from it (server cardNotRead)
    const shown = whole !== undefined && wholeTextShown(pending.message);
    // #4489: one dispatch. The existing receipt (Allowed once, Routine
    // confirmed, Declined) stays in the thread at the click and the pin
    // drops it; the waiting turn shows working again (a durable request
    // waits on no turn). A refused answer opens the card again.
    dispatch({
      type: "decideRequest",
      threadId: where,
      requestId,
      behavior,
      message: behavior === "deny" ? DENIED_BY_THE_USER : undefined,
      reviewedSha256: behavior === "allow" ? reviewedSha256 : undefined,
      ...(behavior === "allow" && shown ? { shown: whole } : {}),
      // a harness-native card (peer comms) remembers a grant on the bot; a
      // provider's card hands the allow to the provider for its session
      alwaysAllow: always && bot && pending.allowKey ? { botId: bot.id, key: pending.allowKey } : undefined,
      always: always && !pending.allowKey && pending.allowSession ? true : undefined,
      rememberCommand: rememberCommand || undefined,
      rule,
      ...(ruleScope ? { ruleScope } : {}),
      // #5363: the receipt must say Always allowed when Always allow was
      // chosen; settle used to carry only `answered`, so the pill read Allowed once.
      settle: {
        answered: behavior,
        ...(pending.message.card?.ruleSaveError ? { ruleSaveError: undefined } : {}),
        ...(always && pending.allowKey ? { alwaysAllowed: pending.allowKey } : {}),
        ...(rule && savedRule(ruleScope) && (shown || whole === undefined) ? { ruleSaved: { id: "saved", behavior: rule, description: savedRule(ruleScope)!.description } } : {}),
        ...(keeps(rule) === undefined ? {} : { ruleKept: keeps(rule) }),
      },
      ...(durableRequest ? {} : { resumes: true }),
      ...(onDecideFailed ? { onError: () => onDecideFailed() } : {}),
    });
    // #10168: the card leaves with the button that answered it, which would
    // drop keyboard focus on the page: the composer takes it (a rule saved
    // first answers through here too). Never after a tap or a click: on a
    // touch screen that focus would raise the keyboard.
    if (click.byKeyboard) returnFocusToComposer();
  };

  // what an answer may say it showed is measured before it leaves: a yes that comes as the words come in sight waits
  // for their count, two frames (lib/request-review.ts answerWhenCounted)
  const decide: typeof sendDecision = (...args) => {
    answerWhenCounted(pending.message, args[0] === "allow", () => {
      if (onDecided?.(args[0], keeps(args[3])) !== false) sendDecision(...args);
    });
  };
  const afterRuleSave = () => {
    if (!ruleDecision) return decide("allow");
    const send = () => {
      ruleDecision.settle();
      sendDecision("allow");
    };
    // the rule is saved and the card is held for this answer: it is never dropped
    if (!answerWhenCounted(pending.message, true, send)) send();
  };

  // #3414: the answers are the chat's ask controls (AskCard), the same
  // height, type and fills as every other card of the chat
  const secondary = cn(ASK_CHIP, ASK_CHIP_IDLE);
  // #10168: the folder-wide grant names what it covers in one long sentence;
  // it folds inside the card instead of running out of it at every width.
  const wideningChip = cn(ASK_CHIP_WRAP, ASK_CHIP_IDLE);
  // "Cancel turn" stops the whole reply: a quiet link, away from the answers
  const quiet = "rounded-md px-1 py-1 text-[12.5px] text-ink-secondary underline-offset-2 hover:text-ink hover:underline";
  // Organization server: a command on the server asked by a member's bot
  // waits for an organization admin; its owner can only stop the turn.
  if (pending.message.card?.adminApproval && ownerOrAdmin !== true) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3 pt-2">
        <button type="button" onClick={onCancelTurn} className={quiet}>
          {t("approval.action.cancelTurn")}
        </button>
        <span role="status" className="flex min-w-0 flex-col text-[12.5px] text-ink-secondary">
          <span>{adminWaitingLine(pending.message.card.adminReason)}</span>
          <span>{adminWillAnswerLine(pending.message.card.adminNames)}</span>
          {adminWaitsOnServerRight(pending.message.card.adminReason) ? <span data-admin-delegate="">{t("approval.adminDelegate")}</span> : null}
        </span>
      </div>
    );
  }
  const singleSkill = isSkillRequest && !pending.message.card?.skillRequest?.batch?.length;
  const allowLabel = isTeamSetup ? pending.message.card?.options[0] : singleSkill
    ? pending.message.card?.skillRequest?.action === "update"
      ? t("approval.action.update")
      : t("approval.action.enable")
    : isSkillRequest || isRoutineRequest || isProfileRequest || isRuleRequest
      ? t("approval.action.confirm")
      : t("approval.action.allowOnce");
  const denyLabel = isSuggestion ? t("approval.action.notNow") : isRoutineRequest || isProfileRequest || isRuleRequest || isTeamSetup ? t("approval.action.cancel") : t("approval.action.deny");
  // The compact answers use the same reservation and dispatch as the sheet.
  // A shortened request opens in full before permission can be given.
  if (needsDetail) {
    return (
      <ApprovalAnswers pending={pending} threadId={pending.threadId ?? threadId} bot={bot} className="flex shrink-0 items-center gap-1 [&_button]:px-2 [&_button]:text-xs" onClickCapture={(event) => { click.byKeyboard = event.detail === 0; }}>
        <button type="button" data-decision="deny" className={secondary} onClick={() => decide("deny")}>{denyLabel}</button>
        <button type="button" data-decision="allow" className={ASK_PRIMARY_BUTTON} onClick={() => {
          if (!needsDetail()) decide("allow");
        }}>{allowLabel}</button>
      </ApprovalAnswers>
    );
  }
  // 2026-10-20 (after the reference design): one "Always allow", one click. It
  // keeps the card's default rule (this bot, this kind of action or this
  // program, never a second panel), answers this request and closes the
  // card. The detailed rule editor lives in Settings > Security only.
  // A send card's Always allow adds the recipient to this bot's list
  // (shared/allowed-recipients.ts), instead of a wider rule.
  // Not on what a text or an email asked: that list answers no such turn.
  const recipientKeys = !durableRequest && orgPolicy.alwaysAllow && bot && ownerRule?.from !== "unproven" && !toolRule
    ? recipientKeysForSendCard(pending.message.card)
    : null;
  const ruleHint = (rule: string) => t("approval.action.alwaysAllowRuleHint", { name: bot?.name ?? t("approval.someone"), rule });
  const alwaysAllow: { run: () => void; hint?: string } | undefined = ownerRule
    ? { run: () => decide("allow", false, false, "allow"), hint: t("approval.action.alwaysAllowRuleHint", { name: bot?.name ?? t("approval.someone"), rule: redactSecretsInText(ownerRule.description) }) }
    : durableRequest ? undefined
      : bot && pending.allowKey ? { run: () => decide("allow", true), hint: t("approval.action.stopAsking", { name: bot.name, key: pending.allowKey }) }
        : canRememberCommand && pending.commandAllowlist ? { run: () => decide("allow", false, true), hint: t("approval.action.alwaysAllowCommandHint", { cwd: pending.commandAllowlist.cwd }) }
          : undefined;
  // 2026-10-26 (#1065): a card of a file or a folder offers two choices,
  // this file (the exact path) and the whole folder (and its subfolders)
  const ownerRuleFolder = ownerRule && !durableRequest ? pending.message.card?.ownerRuleFolder : undefined;
  const widening = !canRemember || unread ? null : !orgPolicy.alwaysAllow && !durableRequest ? (
    <OrgAlwaysAllowOff />
  ) : toolRule ? (
    <>
      {ownerRule && (
        <button
          type="button"
          onClick={() => decide("allow", false, false, "allow")}
          disabled={isSkillRequest && !reviewedSha256}
          title={ruleHint(ownerRule.description)}
          className={cn(secondary, WRAPS, "disabled:cursor-not-allowed disabled:opacity-40")}
          data-always-allow=""
          data-owner-rule="allow"
        >
          {t("approval.action.alwaysAllowRequest")}
        </button>
      )}
      <button
        type="button"
        onClick={() => decide("allow", false, false, "allow", "tool")}
        disabled={isSkillRequest && !reviewedSha256}
        title={ruleHint(toolRule.description)}
        className={cn(secondary, WRAPS, "disabled:cursor-not-allowed disabled:opacity-40")}
        data-always-allow-tool=""
        data-owner-rule="allow"
      >
        {toolRule.scope.providerTool ? toolRule.description : t("approval.action.alwaysAllowMailTool")}
      </button>
    </>
  ) : recipientKeys && bot ? (
    <AlwaysAllowRecipients
      bot={bot}
      keys={recipientKeys}
      className={secondary}
      onStart={ruleDecision?.reserve}
      onSaved={afterRuleSave}
      onFailed={ruleDecision?.release}
    />
  ) : alwaysAllow && ownerRuleFolder ? (
    <>
      <button
        type="button"
        onClick={alwaysAllow.run}
        title={alwaysAllow.hint}
        className={wideningChip}
        data-always-allow=""
        data-owner-rule="allow"
      >
        {t(ownerRuleFolder.writes ? "approval.action.alwaysAllowFileWrite" : "approval.action.alwaysAllowFile")}
      </button>
      <button
        type="button"
        onClick={() => decide("allow", false, false, "allow", "folder")}
        title={t("approval.action.alwaysAllowRuleHint", { name: bot?.name ?? t("approval.someone"), rule: redactSecretsInText(ownerRuleFolder.description) })}
        className={wideningChip}
        data-always-allow-folder=""
        data-owner-rule="allow"
      >
        {t(ownerRuleFolder.writes ? "approval.action.alwaysAllowFolderWrite" : "approval.action.alwaysAllowFolder")}
      </button>
    </>
  ) : alwaysAllow ? (
    <button
      type="button"
      onClick={alwaysAllow.run}
      disabled={isSkillRequest && !reviewedSha256}
      title={alwaysAllow.hint}
      className={cn(secondary, "disabled:cursor-not-allowed disabled:opacity-40")}
      data-always-allow=""
      {...(ownerRule ? { "data-owner-rule": "allow" } : {})}
    >
      {t("approval.action.alwaysAllow")}
    </button>
  ) : !durableRequest && candidate && bot ? (
    // never without the bot: the rule would silently become one for all bots
    <AlwaysAllowCandidate
      candidate={candidate}
      bot={bot}
      threadId={pending.threadId ?? threadId}
      requestId={pending.message.card?.approvalOrigin?.requestId ?? pending.requestId}
      className={secondary}
      onStart={ruleDecision?.reserve}
      onSaved={afterRuleSave}
      onFailed={ruleDecision?.release}
    />
  ) : !durableRequest && pending.allowSession ? (
    <button type="button" onClick={() => decide("allow", true)} title={t("approval.action.alwaysAllowSessionHint")} className={secondary} data-always-allow="">
      {t("approval.action.alwaysAllow")}
    </button>
  ) : null;
  // 2026-10-21 (parité R10, ligne 80): a screen action on the person's own
  // computer whose app the server read says which app, and what Always
  // allow then covers ("Osprey peut voir Safari, y cliquer et y saisir du
  // texte sur cet ordinateur").
  const computerApp = ownerRule?.tool === "computer_app" && typeof ownerRule.scope?.app === "string" ? ownerRule.scope.app : null;
  const appLine = computerApp ? (
    <span className="min-w-0 text-[12.5px] leading-5 text-ink-secondary" data-computer-app="">
      {t("approval.computerApp.line", { name: bot?.name ?? t("approval.someone"), app: computerApp })}
    </span>
  ) : null;
  // 2026-10-22: why a card still shows although the bot is on auto mode and
  // has rules — a risky action (a deletion, an external send, a payment) no
  // rule covers. Name the risk type in human terms; "Toujours permettre"
  // (the candidate button below) authors a correctly scoped rule that covers
  // it. Not shown when a rule notice already explains (card.customRule), nor
  // on the owner-rule path.
  const riskHint = candidate && candidate.risks.length > 0 && !ownerRule && !pending.message.card?.customRule ? (
    <span className="basis-full min-w-0 text-[12.5px] leading-5 text-ink-secondary" data-approval-risk-hint="">
      {t("approval.whyRisk", { kinds: riskList(candidate.risks) })}
    </span>
  ) : null;
  // M-20261224-016: what the widest of the three answers covers, in words, before it is chosen
  const toolRuleCovers = widening && toolRule && !toolRule.scope.providerTool && orgPolicy.alwaysAllow ? (
    <span className="basis-full min-w-0 text-[12.5px] leading-5 text-ink-secondary" data-mail-tool-covers="">
      {t("approval.action.alwaysAllowMailToolCovers")}
    </span>
  ) : null;
  // D-20261226-002: the rule comes with the answer, and is kept only from a card whose words were all on screen
  const ruleComesWithAnswer = widening && (orgPolicy.alwaysAllow || durableRequest) && (toolRule || (ownerRule && !(recipientKeys && bot)));
  const keepsNoRule = ruleComesWithAnswer && pending.message.card?.wholeText !== undefined ? <KeepsNoRule messageId={pending.message.id} /> : null;
  const ruleSaveError = pending.message.card?.ruleSaveError;
  const ruleError = ruleSaveError && (
    <div role="alert" className="basis-full text-[12px] text-danger">{t("botPanel.rules.error", { error: ruleSaveError })}</div>
  );
  return (
    <ApprovalAnswers pending={pending} threadId={pending.threadId ?? threadId} bot={bot} ref={answersRef} className="flex flex-wrap items-center gap-2 px-4 pb-3 pt-2.5" data-approval-actions={active ? variant : undefined} onClickCapture={(event) => { click.byKeyboard = event.detail === 0; }}>
      {appLine}
      {riskHint}
      {toolRuleCovers}
      {keepsNoRule}
      {/* #10228: a phone-width floating card lists the answers one per row,
      Allow once on top; the DOM order never changes, only the column does. */}
      <div {...(allowFirst ? { "data-allow-first": "" } : {})} className={allowFirst
        ? "flex w-full flex-col-reverse items-stretch gap-2"
        : cn("flex flex-wrap items-center justify-end gap-2", variant === "inline" ? "w-full" : "ms-auto")}>
        <button
          type="button"
          data-decision="deny"
          onClick={() => decide("deny")}
          ref={active && isTeamSetup ? focusTeamSetupDismiss : undefined}
          className={variant === "inline" ? cn(secondary, "me-auto") : cn(ASK_CHIP, "border-transparent bg-ink/[0.07] text-danger hover:bg-danger/10")}
        >
          {denyLabel}
        </button>
        {widening}
        {review && unread ? (
          <button type="button" data-decision="review" onClick={review.advance} className={ASK_PRIMARY_BUTTON}>
            {t(review.open ? "approval.review.continue" : "approval.review.open")}
          </button>
        ) : (
          <button
            type="button"
            data-decision="allow"
            onClick={() => decide("allow")}
            disabled={isSkillRequest && !reviewedSha256}
            className={ASK_PRIMARY_BUTTON}
          >
            {allowLabel}
          </button>
        )}
      </div>
      {ruleError}
    </ApprovalAnswers>
  );
}

/** The composer's approval box: one request at a time, a "1 of 2"
 * stepper when several wait, and the decisions under it. */
export function PendingApprovalBox({
  approvals,
  threadId,
  botFor,
  onCancelTurn,
  locale,
  initialRequestId,
  onActiveRequest,
}: {
  approvals: Pending[];
  threadId: string;
  botFor: (pending: Pending) => Bot | undefined;
  onCancelTurn: () => void;
  locale?: string;
  initialRequestId?: string;
  /** The request the stepper just showed. Called in the same click as the
   * box's own state, so a host can follow without a later effect. */
  onActiveRequest?: (requestId: string) => void;
}) {
  const dispatch = useStoreDispatch();
  const [requestId, setRequestId] = useState<string | undefined>(initialRequestId);
  const index = stepperIndex(approvals, requestId);
  const pending = approvals[index];
  if (!pending) return null;
  const key = approvalSurfaceKey(pending.message, pending.threadId ?? threadId);
  // Task and routine heads use this box while their composer has no copy.
  // A stale click on this box yields as soon as that composer owns the card.
  const reserve = () => reserveApproval(key);
  const settle = () => settleApproval(key);
  const release = () => reopenApproval(key);
  const readOnly = readOnlyApprovals(approvals);
  const go = (to: number) => {
    const next = approvals[to] && stepperKey(approvals[to]);
    setRequestId(next);
    if (next !== undefined) onActiveRequest?.(next);
  };
  return (
    // #3414: the compact surface every ask of the chat shares (AskCard)
    <div data-chat-card="" className="mb-2 overflow-hidden rounded-3xl menu-edge bg-composer">
      {/* locale: the panel is memoized and its other props do not
          change with the language (see MessagesList in ChatView) */}
      <PendingApprovalPanel
        key={stepperKey(pending)}
        pending={pending}
        threadId={threadId}
        count={approvals.length}
        index={index}
        bot={botFor(pending)}
        onPrevious={index > 0 ? () => go(index - 1) : undefined}
        onNext={index < approvals.length - 1 ? () => go(index + 1) : undefined}
        locale={locale}
        // #3471: the same quiet skip as the pinned card's, at the row's end
        controls={<CardCloseButton
          label={t("waitingCard.skipAria")}
          onClick={() => dispatch({ type: "skipCard", threadId: pending.threadId ?? threadId, requestId: pending.message.card?.approvalOrigin?.requestId ?? pending.requestId, tool: true })}
        />}
        allowAllReadOnly={readOnly.length > 1
          ? {
              count: readOnly.length,
              onAllow: () => {
                for (const each of readOnly) {
                  const id = approvalSurfaceKey(each.message, each.threadId ?? threadId);
                  if (!reserveApproval(id)) continue;
                  settleApproval(id);
                  dispatch({ type: "decideRequest", threadId: each.threadId ?? threadId, requestId: each.message.card?.approvalOrigin?.requestId ?? each.requestId, behavior: "allow", onError: () => reopenApproval(id) });
                }
              },
            }
          : undefined}
      />
      <PendingApprovalActions
        key={`${key}-actions`}
        pending={pending}
        threadId={threadId}
        bot={botFor(pending)}
        onDecided={() => {
          if (!reserve()) return false;
          settle();
          return true;
        }}
        onDecideFailed={release}
        ruleDecision={{ reserve, settle, release }}
        // a parallel task's "cancel" stops that task, a bot-to-bot
        // conversation's stops that conversation's turn, never this one's
        onCancelTurn={pending.threadId && pending.threadId !== threadId && botFor(pending)
          ? pending.askedBy !== undefined
            ? () => dispatch({ type: "interrupt", botId: botFor(pending)!.id, threadId: pending.threadId! })
            : () => dispatch({ type: "stopParallelTask", botId: botFor(pending)!.id, threadId: pending.threadId! })
          : onCancelTurn}
      />
    </div>
  );
}
