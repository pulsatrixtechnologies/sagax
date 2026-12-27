// The open request of the Inbox tray [D-20261212-052]: one row naming who
// asks, where and since when, with the way to its conversation, Ignore and
// Skip, then the conversation's own card drawn flat inside it (QuestionCard
// embedded, the approval panel and its row of answers as the transcript draws
// them, the X draft card, a bot's "needs you" card), so a request reads and
// answers the same here as in the chat, with the same grants. Once answered
// it folds to two lines: what was decided and what the bot does next.
import { ArrowUpRight, Check, Cloud, EyeOff, Globe, HardDrive, KeyRound, Laptop, Lock, MonitorSmartphone, Server, SkipForward, X } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";

import type { InboxApproval, InboxDestination } from "../../../shared/approvals-inbox";
import { answerPersonRequest } from "@/components/InputRequestCard";
import { AttentionCard } from "@/components/AttentionCard";
import { PendingApprovalActions, PendingApprovalPanel, pendingApprovals } from "@/components/PendingApproval";
import { QuestionCard, settledQuestionLine } from "@/components/QuestionCard";
import { SuggestionFeedback } from "@/components/SuggestionFeedback";
import { WakeFeedback, useOwnsBot } from "@/components/WakeFeedback";
import { XHeldDraft, heldXDraftOf } from "@/components/XHeldDraft";
import { answerProactive, attentionOf, inboxPreview, inboxTitle, inboxWhere, markHandled, withoutIds } from "@/lib/approvals-inbox";
import { cn } from "@/lib/cn";
import { activeLocale, t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
import { api, type Bot, type Message } from "@/state/store";
import { NoRuleKeptNote, withRuleKept } from "../ApprovalCard.tsx-parts/RuleReceipt";
import { ASK_CHIP, ASK_CHIP_IDLE, ASK_PRIMARY_BUTTON } from "../AskCard";
import { ageLabel, InboxAvatar } from "./ApprovalRow";
import { bulkable, inboxSkipAction, type InboxDecision, type InboxOutcome, type InboxTrayList } from "./useInboxTrayList";

/** The tray's card: the inset fill of the menu surface, 14px corners inside the tray's 20. */
export const TRAY_CARD = "rounded-[14px] bg-inset";
/** With the keyboard on the tray itself (a keyboard open, J and K), the open
 * item wears the focus ring: it is what Y, N, S and the letters answer. */
export const TRAY_OPEN_FOCUS = "group-focus-visible/tray:ring-2 group-focus-visible/tray:ring-focus";
/** An open card holds the conversation's own cards, whose boxes (the facts
 * of an approval, a field) are drawn in the inset fill too: inside it they
 * take the menu surface's own fill, so a box still reads as a box. */
const TRAY_OPEN_CARD = cn(TRAY_CARD, TRAY_OPEN_FOCUS, "p-3 *:[--color-inset:var(--menu-fill)]");
/** A quiet icon control of the tray (its head, a card's top row): the app's own icon button. */
export const TRAY_ICON_BUTTON = "ui-icon-button relative shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";
/** The neutral 28px pill and the blue one, the chat cards' own controls. */
export const TRAY_PILL = cn(ASK_CHIP, ASK_CHIP_IDLE);
export const TRAY_PILL_PRIMARY = ASK_PRIMARY_BUTTON;

const DESTINATION_ICON: Record<InboxDestination, typeof Laptop> = {
  computer: Laptop, vm: MonitorSmartphone, sandbox: HardDrive, server: Server, cloud: Cloud, browser: Globe,
};

export function TrayTick({ checked, label, onToggle }: { checked: boolean; label: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      data-inbox-tick=""
      onClick={(event) => { event.stopPropagation(); onToggle(); }}
      className={cn("flex size-[18px] shrink-0 items-center justify-center rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
        checked ? "border-accent bg-accent text-accent-ink" : "border-ink-tertiary bg-transparent")}
    >
      {checked && <Check size={12} strokeWidth={3} aria-hidden="true" />}
    </button>
  );
}

/** Who asks, where, since when; the card's controls at the end of the row. */
function WhoRow({ entry, bot, when, tick, children }: { entry: InboxApproval; bot?: Bot; when: string; tick?: ReactNode; children?: ReactNode }) {
  const where = withoutIds(inboxWhere(entry));
  const at = new Date(entry.at);
  return (
    <div className="flex min-w-0 items-center gap-2.5" data-inbox-who="">
      {tick}
      <InboxAvatar bot={bot} name={entry.botName} size={24} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold leading-4 text-ink">
          <span className="min-w-0 truncate">{entry.botName}</span>
          {entry.confidential && <Lock size={11} aria-label={t("approvals.confidential")} className="shrink-0 text-ink-secondary" />}
        </div>
        <div className="mt-0.5 truncate text-[11.5px] leading-[14px] text-ink-secondary">
          {where && <>{where} · </>}
          <time dateTime={at.toISOString()} title={at.toLocaleString(activeLocale())}>{when}</time>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">{children}</div>
    </div>
  );
}

/** What the old screen said beside the card and the card itself does not:
 * whose request it is, where it would run, that it asks for a security key. */
function CardFacts({ entry }: { entry: InboxApproval }) {
  const Destination = entry.destination ? DESTINATION_ICON[entry.destination] : undefined;
  const shared = entry.scope === "mine" ? null : entry.scope;
  if (!shared && !Destination && !entry.needsKey) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] leading-4 text-ink-secondary" data-inbox-facts="">
      {shared && <span className="rounded-full bg-ink/[0.07] px-1.5 py-px text-[11px] font-medium">{t(`approvals.scope.${shared}`)}</span>}
      {shared && entry.ownerName && <span>{t("approvals.ownedBy", { name: entry.ownerName })}</span>}
      {Destination && entry.destination && (
        <span data-destination={entry.destination} className="inline-flex items-center gap-1">
          <Destination size={12} aria-hidden="true" />
          {t("approvals.runsOn", { place: t(`approvals.destination.${entry.destination}`) })}
        </span>
      )}
      {entry.needsKey && <span className="inline-flex items-center gap-1 text-warning"><KeyRound size={12} aria-hidden="true" />{t("approvals.needsKey")}</span>}
    </div>
  );
}

export function InboxOpenCard({ entry, list }: { entry: InboxApproval; list: InboxTrayList }) {
  const bot = list.bots.get(entry.botId);
  const openLabel = t("pinned.seeInConversation");
  const ignoreLabel = t("approvals.ignore");
  const skipLabel = t("waitingCard.skipAria");
  const selecting = list.bulk.selecting && bulkable(entry);
  return (
    <section data-inbox-open={entry.kind} data-key={entry.key} aria-label={inboxTitle(entry)} className={TRAY_OPEN_CARD}>
      <WhoRow
        entry={entry}
        bot={bot}
        when={ageLabel(entry.at, list.now)}
        tick={selecting ? <TrayTick checked={list.bulk.checked.has(entry.key)} label={t("approvals.select", { title: inboxTitle(entry) })} onToggle={() => list.bulk.toggle(entry.key)} /> : undefined}
      >
        <button type="button" data-approval-open-chat="" aria-label={openLabel} title={openLabel} className={TRAY_ICON_BUTTON} onClick={() => list.openChat(entry)}>
          <ArrowUpRight size={15} aria-hidden="true" />
        </button>
        <button type="button" data-inbox-ignore="" aria-label={ignoreLabel} title={ignoreLabel} className={TRAY_ICON_BUTTON} disabled={list.changingIgnore !== null} onClick={() => { void list.changeIgnored(entry, true); }}>
          <EyeOff size={15} aria-hidden="true" />
        </button>
        {inboxSkipAction(entry) && (
          <button type="button" data-inbox-skip="" aria-label={skipLabel} title={skipLabel} aria-keyshortcuts="S" className={TRAY_ICON_BUTTON} onClick={() => list.skip(entry)}>
            <X size={15} aria-hidden="true" />
          </button>
        )}
      </WhoRow>
      <CardFacts entry={entry} />
      <CardBody entry={entry} bot={bot} list={list} />
    </section>
  );
}

function CardBody({ entry, bot, list }: { entry: InboxApproval; bot?: Bot; list: InboxTrayList }) {
  const message = entry.message as Message | undefined;
  const card = message?.card;
  const pending = useMemo(() => (message && entry.kind !== "question" ? pendingApprovals([message])[0] : undefined), [message, entry.kind]);
  // A meeting or a terminal is answered on its own card in the conversation.
  const ownCard = Boolean(card?.meetingRequest || card?.phoneCallConsent || card?.terminalRequest);
  const decided = (decision: InboxDecision, detail?: string) => list.onDecided(entry, decision, detail);
  const failed = () => list.onDecideFailed(entry.key);
  if (!entry.decidable) {
    return (
      <div className="mt-2" data-inbox-not-yours="">
        <div className="text-[14px] font-semibold leading-5 text-ink">{inboxTitle(entry)}</div>
        <p className="mt-0.5 text-[13px] leading-5 text-ink-secondary">
          {t("approvals.notYoursTitle")} {entry.waitingOn === "admin"
            ? t("approvals.waitingAdmin")
            : t("approvals.waitingOn", { name: entry.waitingOnName ?? entry.ownerName ?? t("approval.someone") })}
        </p>
      </div>
    );
  }
  if (entry.kind === "attention" && attentionOf(entry)) return <TrayAttention entry={entry} bot={bot} onDecided={decided} onDecideFailed={failed} />;
  if (entry.proactiveId && card) return <TrayProposal entry={entry} title={inboxTitle(entry)} words={card.subtitle} options={card.options} onDecided={decided} onDecideFailed={failed} />;
  if (entry.kind === "question" && message) {
    return (
      <div className="mt-2" data-inbox-question="">
        <QuestionCard embedded threadId={entry.threadId} bot={{ name: entry.botName }} message={message} onAnswered={(answer) => decided("answer", settledQuestionLine(card?.questionRequest?.questions ?? [], answer).value)} onAnswerFailed={failed} />
      </div>
    );
  }
  if (pending && !ownCard && heldXDraftOf(pending.message)) {
    // #4638: the same X draft card as the chat's pinned card, one card, one state
    return (
      <div className="mt-2" data-inbox-x-post="">
        <XHeldDraft
          key={entry.key}
          message={pending.message}
          threadId={pending.threadId ?? entry.threadId}
          requestId={pending.message.card?.approvalOrigin?.requestId ?? pending.requestId}
          onDecided={decided}
          onDecideFailed={failed}
        />
      </div>
    );
  }
  if (pending && !ownCard) {
    return (
      // the panel and its answers bring the transcript card's own 16px gutters: the tray's card already has 12
      <div className="-mx-4 -mb-3" data-inbox-approval="">
        <PendingApprovalPanel pending={pending} count={1} index={0} bot={bot} locale={activeLocale()} inline hostNamesAsker />
        <PendingApprovalActions
          key={entry.key}
          pending={pending}
          threadId={entry.threadId}
          answerAddress={entry.chatTarget && card?.approvalOrigin && card.requestId
            ? { threadId: entry.chatTarget.threadId, requestId: card.requestId }
            : undefined}
          bot={bot}
          variant="inline"
          onCancelTurn={() => list.cancelTurn(entry)}
          onDecided={(behavior, ruleKept) => list.onDecided(entry, behavior, undefined, ruleKept)}
          onDecideFailed={failed}
        />
      </div>
    );
  }
  return (
    <div className="mt-2" data-inbox-in-thread="">
      <div className="text-[14px] font-semibold leading-5 text-ink">{inboxTitle(entry)}</div>
      <p className="mt-0.5 text-[13px] leading-5 text-ink-secondary">{t("approvals.answerInThread")}</p>
      <button type="button" onClick={() => list.openChat(entry)} className={cn(TRAY_PILL_PRIMARY, "mt-2.5 max-w-full")}>
        {/* a long bot name is cut here, never past the card */}
        <span className="min-w-0 truncate">{t("approvals.openChat", { bot: entry.botName })}</span>
      </button>
    </div>
  );
}

const OUTCOME_LABEL = {
  allow: "approvals.outcome.allowed", deny: "approvals.outcome.denied", answer: "approvals.outcome.answered", skip: "waitingCard.skipped",
} as const;

/** The answered request, folded in its place: what it asked, what was
 * decided, what its bot does next. Its conversation stays one click away. */
export function InboxOutcomeCard({ outcome, list }: { outcome: InboxOutcome; list: InboxTrayList }) {
  const { entry, decision } = outcome;
  const Icon = decision === "deny" ? X : decision === "skip" ? SkipForward : Check;
  const preview = decision === "allow" || decision === "deny" ? inboxPreview(entry) : null;
  const detail = outcome.detail ? withoutIds(outcome.detail) : preview?.text ?? "";
  const openLabel = t("pinned.seeInConversation");
  return (
    <section role="status" data-outcome={decision} data-key={entry.key} className={cn(TRAY_CARD, "approval-row-enter p-3")}>
      <WhoRow entry={entry} bot={list.bots.get(entry.botId)} when={t("approvals.age.now")}>
        <button type="button" data-approval-open-chat="" aria-label={openLabel} title={openLabel} className={TRAY_ICON_BUTTON} onClick={() => list.openChat(entry)}>
          <ArrowUpRight size={15} aria-hidden="true" />
        </button>
      </WhoRow>
      <div className="mt-2 text-[14px] font-semibold leading-5 text-ink">{inboxTitle(entry)}</div>
      <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[13px] leading-5 text-ink-secondary">
        <Icon size={14} strokeWidth={2.4} aria-hidden="true" className={cn("shrink-0", decision === "deny" ? "text-danger" : decision === "skip" ? "text-ink-tertiary" : "text-success")} />
        <span className="min-w-0 truncate">
          {withRuleKept(t(OUTCOME_LABEL[decision]), outcome.ruleKept)}
          {detail && <>{t("pinned.foldedSeparator")}<span className={preview?.code && !outcome.detail ? "font-mono text-[12px]" : undefined}>{detail}</span></>}
        </span>
      </div>
      <NoRuleKeptNote card={{ answered: decision, ruleKept: outcome.ruleKept }} className="text-[12.5px] leading-[18px] text-ink-secondary" />
      {decision !== "skip" && (
        <div className="text-[12.5px] leading-[18px] text-ink-tertiary">
          {t(decision === "deny" ? "approvals.outcome.deniedNext" : "approvals.outcome.resumes", { bot: entry.botName })}
        </div>
      )}
    </section>
  );
}

/** #2689: a bot's "needs you" card, answered in place (its words go into the
 * thread the bot asked in, as in the conversation), or marked handled. */
function TrayAttention({ entry, bot, onDecided, onDecideFailed }: {
  entry: InboxApproval;
  bot?: Bot;
  onDecided: (decision: InboxDecision) => void;
  onDecideFailed: () => void;
}) {
  const card = attentionOf(entry)!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handled = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    onDecided("answer");
    try {
      await markHandled(entry);
    } catch (failure) {
      setError(readableError(failure));
      onDecideFailed();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-2" data-inbox-attention="">
      <AttentionCard
        card={card}
        bot={bot}
        onReply={async (text) => {
          const messageId = entry.messageId ?? entry.requestId.slice("attention:".length);
          await answerPersonRequest(card, text, { botId: entry.botId, threadId: entry.threadId, messageId });
          onDecided("answer");
        }}
      />
      <div className="mt-2.5 flex items-center gap-2">
        <button type="button" disabled={busy} onClick={() => void handled()} className={TRAY_PILL} data-testid="inbox-attention-handled">
          <Check size={14} aria-hidden="true" />{t("approvals.attention.handled")}
        </button>
        {error && <span className="text-[12.5px] text-danger">{error}</span>}
      </div>
      {/* #2694: less of this kind of wake, from the Inbox as in the conversation */}
      <WakeFeedback
        className="mt-2"
        botId={card.botId}
        topic="attention"
        value={card.feedback}
        threadId={entry.threadId}
        messageId={entry.requestId.startsWith("attention:") ? entry.requestId.slice("attention:".length) : undefined}
      />
    </div>
  );
}

/** #2689: a proactive proposal (the bot offers to handle an event): its
 * own yes and no, as on the card in the conversation. */
function TrayProposal({ entry, title, words, options, onDecided, onDecideFailed }: {
  entry: InboxApproval;
  title: string;
  words?: string;
  options: readonly string[];
  onDecided: (decision: InboxDecision) => void;
  onDecideFailed: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const owns = useOwnsBot(entry.botId);
  const answer = async (accept: boolean) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    onDecided(accept ? "allow" : "deny");
    try {
      await answerProactive(entry, accept);
    } catch (failure) {
      setError(readableError(failure));
      onDecideFailed();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-2" data-inbox-proactive="">
      <div className="text-[14px] font-semibold leading-5 text-ink">{title}</div>
      {words?.trim() && <p className="mt-0.5 text-[13px] leading-5 text-ink-secondary">{withoutIds(words)}</p>}
      <div className="mt-2.5 flex flex-wrap items-center justify-end gap-2">
        <button type="button" disabled={busy} data-decision="deny" onClick={() => void answer(false)} className={cn(TRAY_PILL, "me-auto")}>{options[1] ?? t("approvals.proactive.decline")}</button>
        <button type="button" disabled={busy} data-decision="allow" onClick={() => void answer(true)} className={TRAY_PILL_PRIMARY}>{options[0] ?? t("approvals.proactive.accept")}</button>
      </div>
      {error && <p className="mt-2 text-[12.5px] text-danger">{error}</p>}
      {/* #2694: thumbs and "Moins de ça" on the proposal, as on its card in the conversation */}
      {entry.proactiveId && owns && (
        <SuggestionFeedback
          className="mt-2"
          onPick={async (choice) => {
            await api(`/api/bots/${encodeURIComponent(entry.botId)}/proactive/${encodeURIComponent(entry.proactiveId!)}/feedback`, { method: "POST", body: JSON.stringify({ choice }) });
          }}
        />
      )}
    </div>
  );
}
