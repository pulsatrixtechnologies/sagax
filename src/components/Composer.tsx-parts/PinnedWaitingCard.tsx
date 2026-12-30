// The pinned card over the composer (#3214): what the bots of this
// conversation wait on from the person, stuck above the box until answered.
//
// Every open question (a bot's structured ask) and every approval of the
// conversation is in here, oldest first, one at a time with "1 of N" and
// arrows when several wait. Answering one drops it out and the next moves
// up. The card itself is the existing one (QuestionCard, the approval panel
// and its row of answers), drawn flat inside this frame: same rows, same
// buttons, same remembered grants. A chevron folds it to one line that still
// names who waits and for what; it never hides while something is pending.
// "See in the conversation" scrolls the transcript to where the bot asked.
//
// #3681 (the owner, 2026-11-11): while an item waits here the conversation
// draws no card for it (pinnedHeldIds, read by the transcript from this same
// list); once answered, skipped or expired its record is back at its place.
//
// #3414: one compact card, the chat's ask surface (AskCard), with one row on
// top. An approval's title is that row ("Orla wants to view alerts"), its
// jump, stepper and fold on the right: no header bar of its own, the bot
// named once. A question keeps one quiet line naming who waits, since the
// question card's title is the question itself; so does an approval whose
// title does not name the bot (a proposal, a room's member bot).
//
// #3543: the items are the server's own (src/lib/pinned-waiting.ts), the
// same list Today and the connector read: the app builds none from the
// conversation. An item of a kind this app does not know is drawn with its
// text, and "See in the conversation" opens its conversation.
import { useChatBubbleWidthClasses } from "@/lib/chat-bubble-width";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { ChevronDown, ChevronUp, CornerLeftUp } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { PinnedItem } from "@/lib/pending-question";
import { pinnedItemsFrom, servedItemPlace, servedWidgetMessage, servedWordsCard, stillListed } from "@/lib/pinned-waiting";
import { plainPreviewText } from "@/lib/plain-preview";
import { useShowThreads } from "@/lib/thread-preferences";
import { openThread, type Bot, type Message, type useStore } from "@/state/store";
import { useStoreDispatch, useStoreGetter } from "@/state/store-selector";
import { groupWaitingCards, type ServedWaitingItem } from "../../../shared/waiting-items";
import { pinnedWaitingFace } from "@/lib/waiting-card-face";
import { dockPinned } from "@/lib/shell-facts";
import { WaitingCardFold } from "../WaitingCardFold";
import { FoldedPinnedCard } from "./FoldedPinnedCard";
import { PendingApprovalActions, PendingApprovalPanel, readOnlyApprovals, Stepper, type Pending } from "../PendingApproval";
import { XHeldDraft, heldXDraftOf } from "../XHeldDraft";
import { QuestionCard } from "../QuestionCard";
import { MeetingCard } from "../MeetingCard";
import { PhoneCallConsentCard } from "../PhoneCallConsentCard";
import { PersonRequestCard, ServedItemCard, skipPersonRequest, skipPlace } from "../InputRequestCard";
import { PinnedCardAction } from "./PinnedCardAction";
import { CardMarkdown } from "../CardMarkdown";
import { OptionCard } from "../OptionCard";
import { WidgetMessage } from "../widget/WidgetMessage";

/** How much of the question the folded line keeps. */
const FOLDED_TEXT_MAX = 72;

/** The pinned card's own state, kept by the composer session so the box
 * knows which item the person is on (typing answers that one). `served` is
 * the server's list for this conversation, `threadId` the conversation on
 * screen, `fresh` its transcript in the store and `approvals` its live
 * approvals, which add who asked (src/lib/pinned-waiting.ts). */
export function usePinnedWaiting(served: readonly ServedWaitingItem[], threadId = "", fresh: readonly Message[] = [], approvals: readonly Pending[] = [], inlineApprovals = false, inlineQuestions = false) {
  // #4438: an item answered here leaves at once, before the server's list
  // is read again, even when its card lives where the store has not loaded
  // it; the list dropping it forgets it, a failed answer brings it back
  const [answeredHere, setAnsweredHere] = useState<ReadonlySet<string>>(() => new Set());
  // #5357: an admin-approval card the person hid with X; the request keeps
  // waiting for an admin and stays reachable from the conversation
  const [hiddenHere, setHiddenHere] = useState<ReadonlySet<string>>(() => new Set());
  const answered = stillListed(answeredHere, served);
  const hidden = stillListed(hiddenHere, served);
  const open = pinnedItemsFrom(served, threadId, fresh, approvals, answered);
  const questions = inlineQuestions ? open.filter(item => item.kind === "question") : [];
  const waiting = open.filter((item) => !hidden.has(item.key) && !(inlineQuestions && item.kind === "question"));
  const approvalItems = inlineApprovals ? waiting.filter((item) => item.kind === "approval") : [];
  const items = inlineApprovals ? waiting.filter((item) => item.kind !== "approval") : waiting;
  // Alike cards fold under the newest. `items` stays the full list so the
  // hold still covers a folded card and the transcript does not draw it too.
  const groups = groupWaitingCards(items, pinnedWaitingFace);
  // the item is remembered by key, not by position: one answered ahead of
  // it must not move the person to another request
  const [place, setPlace] = useState<{ key: string; at: number } | undefined>(undefined);
  const [collapsed, setCollapsed] = useState(false);
  // #3471: the item the person was on left (answered, skipped, expired):
  // the one after it moves up into its place, never back to the first
  const found = place ? groups.findIndex((group) => group.visible.key === place.key || group.folded.some((item) => item.key === place.key)) : -1;
  const index = found >= 0 ? found : Math.min(place?.at ?? 0, Math.max(0, groups.length - 1));
  const current = groups[index]?.visible;
  return {
    items,
    inlineQuestions: questions,
    // #9817: an item hidden from the pin still waits, so it still counts
    sole: open.length === 1,
    groups,
    approvalItems,
    index,
    current,
    go: (to: number) => {
      const target = groups[to]?.visible;
      setPlace(target ? { key: target.key, at: to } : undefined);
    },
    collapsed,
    setCollapsed,
    answered: (key: string) => setAnsweredHere((before) => new Set([...stillListed(before, served), key])),
    answerFailed: (key: string) => setAnsweredHere((before) => {
      if (!before.has(key)) return before;
      const next = new Set(before);
      next.delete(key);
      return next;
    }),
    hide: (key: string) => setHiddenHere((before) => new Set([...stillListed(before, served), key])),
  };
}

export type PinnedWaiting = ReturnType<typeof usePinnedWaiting>;

/** The words of what waits, for the folded line: read as plain words, never
 * the bot's Markdown (M-20261119-045). */
export function pinnedItemText(item: PinnedItem): string {
  const raw = item.kind === "question"
    ? item.message.card?.questionRequest?.questions[0]?.question ?? item.message.card?.title ?? ""
    : item.kind === "offer"
      ? item.message.card?.title || item.message.card?.subtitle || ""
    : item.kind === "request"
      ? item.card.items[0]?.text ?? ""
    : item.kind === "other"
      ? item.item.title || item.item.text
      : item.pending.message.card?.title || item.pending.detail || item.pending.tool;
  const text = plainPreviewText(raw).replace(/\s+/g, " ").trim();
  return text.length > FOLDED_TEXT_MAX ? `${text.slice(0, FOLDED_TEXT_MAX - 1).trimEnd()}…` : text;
}

/** The message this item came from, when it is in this conversation's
 * transcript (this topic or an earlier one, #3438): a parallel task's
 * approval has nothing to scroll to. An approval of an earlier topic sits
 * in that topic. #3681: while it waits the conversation draws no card for
 * it, so the conversation lands on the words before it (pinnedJumpTarget). */
export function pinnedItemMessageId(item: PinnedItem, threadId: string): string | undefined {
  if (item.kind === "other") return item.item.messageId;
  if (item.kind === "question" || item.kind === "request" || item.kind === "offer") return item.message.id;
  if (!item.threadId && item.pending.threadId && item.pending.threadId !== threadId) return undefined;
  return item.pending.message.id;
}

// #9817: with a direct action on the row, the title keeps a minimum and the
// controls wrap under it on a card too narrow for both
const HEAD_ROW = "@container/pinrow group/pinrow mb-2 flex min-w-0 items-center gap-2 has-[[data-report-done]]:flex-wrap";
const HEAD_TITLE = "min-w-0 flex-1 break-words text-[13px] leading-5 text-ink-secondary group-has-[[data-report-done]]/pinrow:min-w-[7rem]";

export function PinnedWaitingCard({
  pinned,
  threadId,
  bot,
  botFor,
  groupId,
  nameFor,
  onCancelTurn,
  locale,
}: {
  pinned: PinnedWaiting;
  threadId: string;
  /** this conversation's bot (a room has none: each item names its own) */
  bot?: Bot;
  groupId?: string;
  /** who asked an approval: "always allow" is remembered against them */
  botFor: (pending: Pending) => Bot | undefined;
  /** who waits, for the header line */
  nameFor: (item: PinnedItem) => string;
  onCancelTurn: () => void;
  locale?: string;
}) {
  // #3624: the state is read when the person jumps, never subscribed to
  const dispatch = useStoreDispatch();
  const getState = useStoreGetter();
  const showThreads = useShowThreads();
  const { questionBubble } = useInterfaceLayout();
  const widths = useChatBubbleWidthClasses();
  const { groups, index, current, go, collapsed, setCollapsed } = pinned;
  const folded = current ? groups[index]?.folded ?? [] : [];
  const [openKey, setOpenKey] = useState<string | null>(null);
  const focusFold = useRef(false);
  if (!current) return null;
  const groupOpen = openKey === current.key;
  const app = current.kind === "question" && current.message.card?.personOnly ? current.message.card.title : undefined;
  const name = app || nameFor(current);
  const messageId = pinnedItemMessageId(current, threadId);
  // #3438: an item of an earlier topic lives in that topic's thread
  const askedIn = current.threadId ?? threadId;
  const stepper = groups.length > 1
    ? <Stepper index={index} count={groups.length} onPrevious={index > 0 ? () => go(index - 1) : undefined} onNext={index < groups.length - 1 ? () => go(index + 1) : undefined} />
    : null;
  const mark = (
    <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent/15 text-[12px] font-bold leading-none text-accent-text">?</span>
  );
  const foldButton = (
    <button
      type="button"
      ref={(button) => {
        if (button && focusFold.current) {
          focusFold.current = false;
          button.focus({ preventScroll: true });
        }
      }}
      onClick={(event) => {
        focusFold.current = event.detail === 0;
        setCollapsed(!collapsed);
      }}
      aria-expanded={!collapsed}
      aria-label={collapsed ? t("pinned.expand") : t("pinned.collapse")}
      data-pinned-fold=""
      className="flex size-6 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:bg-control hover:text-ink"
    >
      {collapsed ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
    </button>
  );
  // #3543: an item this app cannot draw opens its conversation first (when
  // it sits in another one), then lands on its message
  const jump = () => {
    if (current.kind === "other" && current.threadId && current.threadId !== threadId) openThread(dispatch, { botId: current.item.botId, threadId: current.threadId }, getState(), showThreads);
    if (messageId) dispatch({ type: "focusMessage", threadId: askedIn, messageId });
  };
  // #9817: a sole request's row also carries the direct action, so its jump
  // label goes by the card's width, not the window's
  const byCard = pinned.sole && "item" in current && current.item.kind === "request";
  const jumpButton = messageId || current.kind === "other" ? (
    <button
      type="button"
      onClick={jump}
      className="flex h-6 shrink-0 items-center whitespace-nowrap rounded-full px-1 text-[12px] text-ink-secondary underline-offset-2 hover:text-ink hover:underline"
      aria-label={t("pinned.seeInConversation")}
      title={t("pinned.seeInConversation")}
      data-pinned-jump=""
    >
      {/* narrow: the arrow alone, so the title keeps its room */}
      <CornerLeftUp className={cn("size-4", byCard ? "@[34rem]/pinrow:hidden" : "sm:hidden")} aria-hidden="true" />
      <span className={cn("hidden", byCard ? "@[34rem]/pinrow:inline" : "sm:inline")}>{t("pinned.seeInConversation")}</span>
    </button>
  ) : null;
  // #3471: one quiet skip at the end of the top row, for every kind
  // #5357: an admin-approval card's X only hides the pin; the request keeps waiting
  const cardBotId = current.kind === "question" ? bot?.id ?? current.item.botId : current.item.botId;
  const adminPin = current.kind === "approval" && Boolean(current.pending.message.card?.adminApproval);
  const skip = adminPin
    ? () => pinned.hide(current.key)
    : pinnedItemSkip(current, askedIn, cardBotId, dispatch, groupId);
  const skipButton = <PinnedCardAction key={current.key} item={current} threadId={askedIn} sole={pinned.sole}
    onAnswered={() => pinned.answered(current.key)} onSkip={skip} />;
  const controls = <>{jumpButton}{stepper}{foldButton}{skipButton}</>;
  // the chat's ask surface (AskCard): no outline, no shadow at rest
  const frame = "mb-2 overflow-hidden rounded-3xl menu-edge bg-composer";
  // M-20261119-007: the dock floats over the transcript, so a long ask (a
  // report opened with "Show less", a form) must never outgrow the window:
  // the open card is bounded and scrolls inside itself, the transcript above
  // stays in view and reachable
  const openFrame = "mb-2 max-h-[min(55dvh,32rem)] overflow-y-auto overflow-x-hidden overscroll-contain rounded-3xl menu-edge bg-composer";

  if (collapsed) {
    return (
      <section
        aria-label={t("pinned.aria", { name })}
        ref={dockPinned}
        data-pinned-waiting="collapsed"
        className={cn(frame, "@container/pinrow flex items-center gap-2 py-1.5 pe-1.5 ps-3")}
      >
        {mark}
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="min-w-0 flex-1 truncate text-start text-[13px] leading-5 text-ink hover:text-ink"
          data-pinned-folded-line=""
        >
          <span className="font-semibold">{t("pinned.waiting", { name })}</span>
          <span className="text-ink-secondary">{t("pinned.foldedSeparator")}{pinnedItemText(current)}</span>
        </button>
        {stepper}
        {foldButton}
        {skipButton}
      </section>
    );
  }

  return (
    <section
      aria-label={t("pinned.aria", { name })}
      ref={dockPinned}
      data-pinned-waiting="open"
      className={cn(openFrame, questionBubble && current.kind === "question" && widths.fit)}
    >
      {current.kind === "other" ? (
        // #3543: a kind this app does not know: its text, and its
        // conversation opens from the top row. #4440: one the server
        // answers in words (a routine run's form) takes them here, as a
        // question in words does, never its text alone
        <div className="px-4 pb-3 pt-2.5" data-pinned-body="other">
          <div className={HEAD_ROW}>
            {mark}
            <span className={HEAD_TITLE} data-pinned-title="">{t("pinned.waiting", { name })}</span>
            {controls}
          </div>
          {/* #10167: a meeting's or a call's consent request answers on its
              own card, never as words with no button */}
          {consentCardOf(current.item, askedIn, name)
            ?? (servedWidgetMessage(current.item)
            ? <WidgetMessage key={current.key} botId={current.item.botId} threadId={askedIn} message={servedWidgetMessage(current.item)!} />
            : servedWordsCard(current.item)
            ? <ServedItemCard key={current.key} item={current.item} />
            // M-20261119-045: the bot's words, drawn as in its bubble
            : <div data-pinned-text=""><CardMarkdown text={current.item.text || current.item.title} draftId={groupId ? `group:${groupId}:${threadId}` : bot ? `bot:${bot.id}:${threadId}` : undefined} className="text-[14px] leading-5 text-ink" /></div>
          )}
        </div>
      ) : current.kind === "request" ? (
        <div className="px-4 pb-3 pt-2.5" data-pinned-body="request">
          <div className={HEAD_ROW}>
            {mark}
            <span className={HEAD_TITLE} data-pinned-title="">{t("pinned.waiting", { name })}</span>
            {controls}
          </div>
          <PersonRequestCard key={current.key} message={current.message} card={current.card} threadId={askedIn} conversationBotId={current.item.botId} embedded />
        </div>
      ) : current.kind === "offer" ? (
        // #3512: an offer the bot posted on its own (the daily brief's, a
        // watch domain's), drawn flat as a question is, skipped from the top row
        <div className="px-4 pb-3 pt-2.5" data-pinned-body="offer">
          <div className={HEAD_ROW}>
            {mark}
            <span className={HEAD_TITLE} data-pinned-title="">{t("pinned.waiting", { name })}</span>
            {controls}
          </div>
          <OptionCard key={current.key} botId={current.message.from?.botId ?? current.item.botId} threadId={askedIn} message={current.message} embedded />
        </div>
      ) : current.kind === "question" ? (
        // #10167: Esc folds the pinned card from anywhere on it, its header
        // row included; a form's own handler runs first and stops propagation
        <div
          className="px-4 pb-3 pt-2.5"
          data-pinned-body="question"
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            setCollapsed(true);
          }}
        >
          {app ? <div className="flex justify-end gap-1">{controls}</div> : (
            <div className={HEAD_ROW}>
              {mark}
              <span className={HEAD_TITLE} data-pinned-title="">{t("pinned.waiting", { name })}</span>
              {controls}
            </div>
          )}
          {!current.message.card?.questionRequest ? (
            <OptionCard key={current.key} botId={cardBotId} groupId={groupId} threadId={askedIn} message={current.message} embedded />
          ) : (
            <QuestionCard
              key={current.key}
              threadId={askedIn}
              bot={questionBot(current.message, bot, name)}
              message={current.message}
              embedded
              onCollapse={() => setCollapsed(true)}
              onAnswered={() => pinned.answered(current.key)}
              onAnswerFailed={() => pinned.answerFailed(current.key)}
            />
          )}
        </div>
      ) : heldXDraftOf(current.pending.message) ? (
        // #4638: a bot's own X post call is the draft card, one card, one state
        // (the same component as the Approvals inbox)
        <div className="px-4 pb-3 pt-2.5" data-pinned-body="x-post">
          <div className={HEAD_ROW}>
            {mark}
            <span className={HEAD_TITLE} data-pinned-title="">{t("pinned.waiting", { name })}</span>
            {controls}
          </div>
          <XHeldDraft
            key={`${current.key}-x`}
            message={current.pending.message}
            threadId={current.pending.threadId ?? askedIn}
            requestId={current.pending.message.card?.approvalOrigin?.requestId ?? current.pending.requestId}
            onDecided={() => pinned.answered(current.key)}
            onDecideFailed={() => pinned.answerFailed(current.key)}
          />
        </div>
      ) : (
        <div data-pinned-body="approval">
          <PendingApprovalPanel
            key={`${current.key}-panel`}
            pending={current.pending}
            count={1}
            index={0}
            bot={botFor(current.pending)}
            askerName={name}
            locale={locale}
            allowAllReadOnly={readOnlyAllowAll(groups.map((group) => group.visible), threadId, dispatch)}
            controls={controls}
          />
          <PendingApprovalActions
            key={`${current.key}-actions`}
            pending={current.pending}
            threadId={askedIn}
            bot={botFor(current.pending)}
            // #4489: Confirm leaves the pin at once. The receipt is the
            // card's own settled row, back in the thread.
            onDecided={() => pinned.answered(current.key)}
            onDecideFailed={() => pinned.answerFailed(current.key)}
            // a parallel task's "cancel" stops that task, a bot-to-bot
            // conversation's stops that conversation's turn, an earlier
            // topic's stops that topic's turn, never this one's
            onCancelTurn={current.pending.threadId && current.pending.threadId !== threadId && botFor(current.pending)
              ? current.pending.askedBy !== undefined || current.threadId
                ? () => dispatch({ type: "interrupt", botId: botFor(current.pending)!.id, threadId: current.pending.threadId! })
                : () => dispatch({ type: "stopParallelTask", botId: botFor(current.pending)!.id, threadId: current.pending.threadId! })
              : onCancelTurn}
          />
        </div>
      )}
      {!collapsed && (
        <WaitingCardFold count={folded.length} open={groupOpen} onToggle={() => setOpenKey(groupOpen ? null : current.key)}>
          {folded.map((item) => (
            <div key={item.key} data-waiting-folded="" className="border-t border-hairline/40">
              <FoldedPinnedCard
                item={item}
                threadId={threadId}
                bot={bot}
                groupId={groupId}
                botFor={botFor}
                name={nameFor(item)}
                locale={locale}
                onAnswered={() => pinned.answered(item.key)}
                onAnswerFailed={() => pinned.answerFailed(item.key)}
                onSkip={foldedSkip(item, threadId, bot, dispatch, groupId, () => pinned.hide(item.key))}
                onCancelTurn={onCancelTurn}
              />
            </div>
          ))}
        </WaitingCardFold>
      )}
    </section>
  );
}

function foldedSkip(item: PinnedItem, threadId: string, bot: Bot | undefined, dispatch: ReturnType<typeof useStore>["dispatch"], groupId: string | undefined, hide: () => void): (() => void) | undefined {
  const askedIn = item.threadId ?? threadId;
  const cardBotId = item.kind === "question" ? bot?.id ?? item.item.botId : item.item.botId;
  if (item.kind === "approval" && item.pending.message.card?.adminApproval) return hide;
  return pinnedItemSkip(item, askedIn, cardBotId, dispatch, groupId);
}

/** How the pinned item is skipped (#3471): an approval or a question by its
 * request, a question in words by its card. Closed as skipped, never denied. */
export function pinnedItemSkip(item: PinnedItem, askedIn: string, conversationBotId: string | undefined, dispatch: ReturnType<typeof useStore>["dispatch"], groupId?: string): (() => void) | undefined {
  // a kind this app does not know is answered in its conversation; #4440:
  // one the server settles by its one route (a routine run's form) is
  // skipped from here, whatever the app draws for it
  if (item.kind === "other") {
    const place = item.item.skippable ? servedItemPlace(item.item) : undefined;
    return place ? () => { void skipPersonRequest(place).catch(() => undefined); } : undefined;
  }
  if (item.kind === "approval") {
    const card = item.pending.message.card;
    const requestId = card?.approvalOrigin?.requestId ?? item.pending.requestId;
    return () => dispatch({ type: "skipCard", threadId: item.pending.threadId ?? askedIn, requestId, tool: true });
  }
  if (item.kind === "question") {
    const requestId = item.message.card?.requestId;
    if (requestId) return () => dispatch({ type: "skipCard", threadId: askedIn, requestId });
    return () => dispatch({ type: "dismissCard", botId: conversationBotId ?? "", threadId: askedIn, messageId: item.message.id, groupId });
  }
  // #3512: an offer is skipped by its proposal, closed as skipped
  if (item.kind === "offer") {
    const proposal = item.message.card?.proactiveProposal;
    const botId = item.message.from?.botId ?? conversationBotId;
    return proposal && botId ? () => dispatch({ type: "skipCard", threadId: askedIn, proposal: { botId, id: proposal.id } }) : undefined;
  }
  const where = skipPlace(item.card, item.message, askedIn, conversationBotId);
  return where ? () => { void skipPersonRequest(where, dispatch, item.message).catch(() => undefined); } : undefined;
}

/** #10167: a meeting's or a phone call's consent request as the
 * conversation's own card (it answers on its own route, so the server lists
 * it here as another kind): the same Approve / Decline buttons, never its
 * words alone. Undefined for every other item. */
function consentCardOf(item: ServedWaitingItem, threadId: string, name: string): ReactNode | undefined {
  const message = item.message && typeof item.message === "object" ? (item.message as Message) : undefined;
  const card = message?.card;
  if (!message || !card) return undefined;
  if (card.meetingRequest) return <MeetingCard key={item.id} botId={item.botId} botName={item.botName || name} threadId={threadId} message={message} />;
  if (card.phoneCallConsent) return <PhoneCallConsentCard key={item.id} botId={item.botId} botName={item.botName || name} threadId={threadId} message={message} />;
  return undefined;
}

function questionBot(message: Message, bot: Bot | undefined, name: string): Pick<Bot, "name"> & { id?: string } {
  if (message.from?.botId && message.from.botId !== bot?.id) return { id: message.from.botId, name };
  return bot ? { id: bot.id, name: bot.name } : { name };
}

/** Several read-only approvals wait: allow them all at once (the same as
 * the approval box's own button). */
function readOnlyAllowAll(items: readonly PinnedItem[], threadId: string, dispatch: ReturnType<typeof useStore>["dispatch"]) {
  const approvals = items.flatMap((item) => (item.kind === "approval" ? [item.pending] : []));
  const readOnly = readOnlyApprovals(approvals);
  if (readOnly.length < 2) return undefined;
  return {
    count: readOnly.length,
    onAllow: () => {
      for (const each of readOnly) dispatch({ type: "decideRequest", threadId: each.threadId ?? threadId, requestId: each.message.card?.approvalOrigin?.requestId ?? each.requestId, behavior: "allow" });
    },
  };
}
