import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ChevronDown, ChevronUp, Timer } from "lucide-react";
import { approvalSurfaceKey, currentRequest, followRequest, reserveApproval, reopenApproval, settleApproval, setMessageExpanded, useApprovalLocations, useApprovalSurface, useModalOverlayCovered } from "@/lib/approval-visibility";
import { cn } from "@/lib/cn";
import { activeLocale, t } from "@/lib/i18n";
import { approvalTimeLeft } from "@/lib/approval-expiry";
import { scrollMotion } from "@/lib/motion";
import { readInChat, reviewPrintOf, useRequestReview } from "@/lib/request-review";
import type { Bot } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { useEmailSender } from "./EmailApproval";
import { ConversationApproval, type ApprovalLineProps } from "./ConversationApproval";
import { CardCloseButton } from "./AskCard";
import { isRuleApproval, PendingApprovalActions, PendingApprovalPanel, type Pending } from "./PendingApproval";
import { heldXDraftOf, XHeldDraft } from "./XHeldDraft";

/** #10228: a floating copy this narrow is a phone card: the three answers
 * list one per row, Allow once on top. A box that measured nothing (the
 * test DOM has no layout) is not narrow. */
const FLOAT_PHONE_MAX = 420;

function useFloatingPhoneWidth(active: boolean, ref: RefObject<HTMLDivElement | null>, line = false) {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    if (!active) {
      setNarrow(false);
      return;
    }
    // a line is only as wide as its words: what says "phone" is the room it
    // has, the first box around it (a `contents` wrapper measures nothing)
    let room = line ? ref.current?.closest("[data-approval-fallback]")?.parentElement : null;
    while (room && room.getBoundingClientRect().width === 0) room = room.parentElement;
    const node = room ?? ref.current;
    if (!node) return;
    const measure = () => {
      const width = node.getBoundingClientRect().width;
      setNarrow(width > 0 && width <= FLOAT_PHONE_MAX);
    };
    measure();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(node);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [active, ref, line]);
  return narrow;
}

/** What the person decides on, in the card: who, what and the way to read it whole. */
const ASKED = "[data-approval-title], [data-approval-summary], [data-approval-command]";
/** A longer text scrolls under the answers, as before: this much of it, in px, is read first. */
const ASKED_MAX = 240;
/** The scroller's own padding over and under the card, and a little air. */
const ASKED_AIR = 16;

/** The line that says more answers wait below, in px (h-7). */
const MORE_PX = 28;

/** Every line of what the card asks, where it is drawn. */
function textLines(card: HTMLElement): DOMRect[] {
  return Array.from(card.querySelectorAll(ASKED)).flatMap((part) => {
    const lines: DOMRect[] = [];
    const words = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
    while (words.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(words.currentNode);
      lines.push(...(range.getClientRects?.() ?? []));
    }
    return lines;
  });
}

interface Foot { under: number; low: boolean; more: boolean }
const WHOLE: Foot = { under: 0, low: false, more: false };

/** The answers of a floating card stay at its foot while what they answer
 * reads above them. In a low window they would cover it (#10796): Deny and
 * Allow once then share the first row, and the wider answers go under the foot
 * by what is missing, one scroll of the card away. The first row and the line
 * that says more waits below never go under. A request read whole keeps its own
 * rule (styles.css). `low` is decided on the answers' ordinary height, so the
 * shorter ones never turn it back: this never loops. */
function useAnswersUnderFoot(active: boolean, ref: RefObject<HTMLDivElement | null>): Foot {
  const [foot, setFoot] = useState<Foot>(WHOLE);
  const now = useRef(WHOLE);
  useLayoutEffect(() => {
    const card = ref.current;
    const put = (next: Foot) => {
      if (next.under === now.current.under && next.low === now.current.low && next.more === now.current.more) return;
      now.current = next;
      setFoot(next);
    };
    const scroller = active ? card?.closest<HTMLElement>("[data-approval-scroller]") : null;
    if (!card || !scroller) return put(WHOLE);
    let ordinary = { width: 0, height: 0 };
    let folded = 0;
    const measure = () => {
      const answers = card.querySelector<HTMLElement>("[data-approval-buttons]");
      const first = answers?.querySelectorAll<HTMLElement>("[data-decision]") ?? [];
      if (!answers || !first.length || card.querySelector("[data-request-text]")) return put(WHOLE);
      const view = scroller.getBoundingClientRect();
      // the foot stands on the scroller's padding
      const room = view.height - (Number.parseFloat(getComputedStyle(scroller).paddingBottom) || 0);
      const box = answers.getBoundingClientRect();
      if (!now.current.low || ordinary.width !== view.width) ordinary = { width: view.width, height: box.height };
      const at = (y: number) => y - view.top + scroller.scrollTop;
      const toggle = card.querySelector<HTMLElement>("[data-expandable-toggle]");
      let asked = Math.max(0, ...Array.from(card.querySelectorAll(ASKED), (part) => at(part.getBoundingClientRect().bottom))) + ASKED_AIR;
      // the way to read a message whole stays in view, and its answers stay where they were once it is open
      if (toggle?.getAttribute("aria-expanded") === "false") folded = asked;
      asked = toggle ? folded || Math.min(asked, ASKED_MAX) : Math.min(asked, ASKED_MAX);
      const low = asked > room - ordinary.height && (now.current.low || scroller.scrollHeight > scroller.clientHeight + 1);
      let under = 0;
      if (low && now.current.low) {
        const row = Math.max(...Array.from(first, (button) => button.getBoundingClientRect().bottom)) - box.top;
        under = Math.max(0, Math.min(Math.ceil(asked - (room - box.height)), Math.floor(box.height - row - ASKED_AIR / 2 - MORE_PX)));
        // never through the middle of a line, nor of the control that opens the message
        const edge = room - box.height + under;
        const crossed = textLines(card).filter(({ top, bottom }) => at(top) < edge - 1 && at(bottom) > edge + 1).map(({ top }) => edge - at(top));
        under = Math.max(0, Math.floor(under - Math.max(0, ...crossed)));
      }
      put({ under, low, more: low && box.bottom > view.bottom + 2 });
    };
    measure();
    // another window: decided again from the ordinary answers
    const again = () => put(WHOLE);
    scroller.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", again);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(scroller);
    observer?.observe(card);
    return () => {
      scroller.removeEventListener("scroll", measure);
      window.removeEventListener("resize", again);
      observer?.disconnect();
    };
  }, [active, ref]);
  // the answers as they are now drawn are measured before the paint
  useLayoutEffect(() => {
    ref.current?.closest("[data-approval-scroller]")?.dispatchEvent(new Event("scroll"));
  }, [foot.low, ref]);
  return foot;
}

/** Says that more answers wait under the foot, and brings them up. It takes no
 * room of its own: nothing moves when it goes. */
function MoreAnswers({ card }: { card: RefObject<HTMLDivElement | null> }) {
  return (
    <div className="sticky bottom-0 z-[2] h-0" data-approval-more="">
      <button type="button" onClick={() => {
        const scroller = card.current?.closest("[data-approval-scroller]");
        scroller?.scrollTo({ top: scroller.scrollHeight, behavior: scrollMotion() });
      }} className="approval-float-fill absolute inset-x-0 -bottom-1.5 flex before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-5 before:bg-gradient-to-t before:from-composer h-7 items-center justify-center gap-1 text-[12px] text-ink-secondary hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset">
        {t("approval.card.moreAnswers")}
        <ChevronDown size={13} aria-hidden="true" />
      </button>
    </div>
  );
}

/** The card left the pane with the keyboard on one of its controls: its
 * floating copy takes it, on the same control when it has it. */
function useFocusFollows(withdrawn: boolean, ref: RefObject<HTMLDivElement | null>, id: string) {
  useLayoutEffect(() => {
    const card = ref.current;
    const focused = document.activeElement;
    if (!withdrawn || !card || focused === card || !card.contains(focused)) return;
    const copy = Array.from(document.querySelectorAll<HTMLElement>("[data-approval-fallback] [data-inline-approval]")).find((each) => each.dataset.inlineApproval === id);
    const same = ["[data-expandable-toggle]", "[data-decision=review]", "[data-decision=allow]", "[data-decision=deny]"].find((control) => focused!.matches(control));
    (copy?.querySelector<HTMLElement>(same ?? "button") ?? copy?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
  }, [withdrawn, ref, id]);
}

/** Whether a floating approval fits a compact line (#9889). An approval rule
 * (read piece by piece), a batch of skills (a list) and a held X draft (an
 * editable post) keep the whole card. */
export function fitsApprovalLine(pending: Pending): boolean {
  return !(isRuleApproval(pending) || pending.message.card?.skillRequest?.batch?.length || heldXDraftOf(pending.message));
}

export function InlineApproval({ pending, threadId, bot, askerName, groupId, conversationBotId, fallback, embedded = false, line, fold, conversationLine }: {
  conversationLine?: ApprovalLineProps;
  pending: Pending;
  threadId: string;
  bot?: Pick<Bot, "id" | "name" | "allowedRecipients">;
  askerName?: string;
  groupId?: string;
  conversationBotId?: string;
  fallback?: { cancel: () => void; source: HTMLDivElement };
  /** Drawn inside the one floating surface, which already owns the fill and the edge. */
  embedded?: boolean;
  /** Draw the floating copy as one compact line (#9889). */
  line?: { onJump: () => void };
  /** The control that opens the line into the card, or folds it back. */
  fold?: { open: boolean; onToggle: () => void };
}) {
  const { message } = pending;
  const dispatch = useStoreDispatch();
  const ref = useRef<HTMLDivElement>(null);
  const key = approvalSurfaceKey(message, pending.threadId ?? threadId);
  const { locations, staticMarkup, expandedMessages } = useApprovalLocations();
  const covered = useModalOverlayCovered();
  const surface = fallback?.source ?? ref.current;
  // Keep the scroll target and its geometry while the reminder owns this request.
  const withdrawn = !fallback && locations.get(key)?.fallback;
  const latest = currentRequest(key, message);
  const canAnswer = staticMarkup || Boolean(latest && surface && locations.get(key)?.element === surface);
  const reserve = () => {
    const current = fallback?.source ?? ref.current;
    return current && currentRequest(key, message) ? reserveApproval(key, current) : false;
  };
  const settle = () => { if (currentRequest(key, message)) settleApproval(key); };
  const decided = () => {
    if (!reserve()) return false;
    settle();
    return true;
  };
  const failed = () => { if (currentRequest(key, message)) reopenApproval(key); };
  useLayoutEffect(() => followRequest(message, pending.threadId ?? threadId), [message, pending.threadId, threadId]);
  const [now, setNow] = useState(Date.now);
  const allowFirst = useFloatingPhoneWidth(Boolean(fallback), ref, Boolean(line));
  const { under, low, more } = useAnswersUnderFoot(Boolean(fallback) && !line, ref);
  useFocusFollows(Boolean(withdrawn), ref, message.id);
  // a request read whole: the press that shows it opens the card with it
  const review = useRequestReview(reviewPrintOf(message.card));
  const wasReading = useRef(review?.open);
  const opening = useRef(false);
  useLayoutEffect(() => {
    if (review?.open && !wasReading.current && line) {
      opening.current = true;
      fold?.onToggle();
    }
    wasReading.current = review?.open;
  }, [review?.open]);
  // the line leaves with its copy of the text, and a text no copy draws is
  // closed: the same press opens it in the card (a row in the thread has none)
  useLayoutEffect(() => {
    if (line || !opening.current) return;
    opening.current = false;
    review?.setOpen(true);
  }, [Boolean(line)]);
  // the chevron is drawn anew with the line or the card: the focus stays on it
  const refocusFold = useRef(false);
  useLayoutEffect(() => {
    if (!refocusFold.current) return;
    refocusFold.current = false;
    ref.current?.querySelector<HTMLElement>("[data-approval-line-fold]")?.focus({ preventScroll: true });
  }, [fold?.open]);
  const deadline = message.card?.expiresAt;
  const seconds = deadline === undefined ? undefined : Math.max(0, Math.ceil((deadline - now) / 1000));
  useApprovalSurface(ref, !latest || fallback || seconds === 0 ? [] : [key], false);
  useEffect(() => {
    if (deadline === undefined || seconds === 0) return;
    // a delay read in days changes at most once a minute here
    const timer = setTimeout(() => setNow(Date.now()), Math.min(seconds !== undefined && seconds > DAY_SECONDS ? 60_000 : 1000, Math.max(0, deadline - Date.now())));
    return () => clearTimeout(timer);
  }, [deadline, seconds, now]);
  const requestId = message.card?.approvalOrigin?.requestId ?? pending.requestId;
  const askedIn = pending.threadId ?? threadId;
  const { control: sender } = useEmailSender(pending, askedIn, bot);
  const stop = fallback?.cancel ?? (() => {
    if (groupId) dispatch({ type: "interruptGroup", groupId, threadId: askedIn });
    else if (bot || conversationBotId) dispatch({ type: "interrupt", botId: bot?.id ?? conversationBotId!, threadId: askedIn });
  });
  // Out of reach with the answers, but its place on the title row is kept: a
  // copy whose title wraps to one line less while the other copy has the card
  // hands it back and forth at each frame.
  const skipRequest = () => dispatch({ type: "skipCard", threadId: askedIn, requestId, tool: true });
  const skip = seconds !== 0 && !message.card?.adminApproval && (
    <div inert={!canAnswer} className={cn("flex shrink-0", !canAnswer && "invisible")}>
      {conversationLine
        ? <button type="button" className="rounded-lg px-2 text-xs text-ink-secondary hover:bg-raised-hover" onClick={skipRequest}>{t("waitingCard.skipAria")}</button>
        : <CardCloseButton label={t("waitingCard.skipAria")} onClick={skipRequest} />}
    </div>
  );
  const controls = fold ? <>
    <button type="button" data-approval-line-fold="" aria-expanded={fold.open} onClick={() => { refocusFold.current = true; fold.onToggle(); }}
      aria-label={t(fold.open ? "approval.line.fold" : "approval.line.open")} title={t(fold.open ? "approval.line.fold" : "approval.line.open")}
      className="flex size-6 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:bg-raised-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
      {fold.open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronUp size={14} aria-hidden="true" />}
    </button>
    {skip}
  </> : skip;
  const quick = conversationLine && seconds !== 0 && !message.card?.adminApproval && fitsApprovalLine(pending)
    && !readInChat(message.card) && !message.card?.teamSetupRequest && !message.card?.skillRequest && !message.card?.routineRequest && !message.card?.profileRequest;
  const answers = (needsDetail?: () => boolean) => (
    heldXDraftOf(message)
      ? <div className="px-4 pb-3 pt-2"><XHeldDraft message={message} threadId={askedIn} requestId={requestId} onDecided={decided} onDecideFailed={failed} /></div>
      : <PendingApprovalActions needsDetail={needsDetail} variant="inline" active={canAnswer} allowFirst={allowFirst} pending={pending} threadId={threadId} bot={bot} onCancelTurn={stop} onDecided={decided} onDecideFailed={failed} ruleDecision={{ reserve, settle, release: failed }} />
  );
  const detail = (
    <>
      <PendingApprovalPanel inline floating={Boolean(fallback)} pending={pending} threadId={threadId} count={1} index={0} bot={bot} askerName={askerName} controls={controls} line={line}
        messageFold={message.card?.confinedRequest?.kind === "person-message" ? {
          expanded: expandedMessages.has(key), onToggle: (open) => setMessageExpanded(key, open), lines: fallback ? 2 : 4,
        } : undefined} />
      {deadline !== undefined && seconds !== undefined && (
        <div className={cn("flex items-center gap-1.5 text-[12px] text-ink-secondary", line ? "ps-[23px]" : "mt-2 px-4")}>
          <Timer size={14} aria-hidden="true" />
          <time dateTime={new Date(deadline).toISOString()} title={new Date(deadline).toLocaleString()} className="tabular-nums">
            {seconds === 0 ? t("approval.pill.expired") : t("approval.card.expiresIn", { time: approvalTimeLeft(seconds, activeLocale()) })}
          </time>
        </div>
      )}
      {(!fallback || canAnswer) && seconds !== 0 && (
        // A confirm dialog over the chat leaves the row painted but inert (no
        // pointer, no keyboard, no assistive tech) until it closes (#8497);
        // only a withdrawn row goes invisible. Grants that name a bot already
        // require that bot. A session grant and a rule written on the card
        // stay when the thread scrolls (#8500).
        <div data-approval-buttons="" inert={!canAnswer || covered} style={under > 0 ? { bottom: -under } : undefined} className={cn(
          !canAnswer && "invisible [&:not([inert])]:visible",
          // over the composer the card and the line scroll: their answers stay
          // at the foot, in view without a scroll, where what they answer reads too
          fallback && "approval-float-fill sticky bottom-0 z-[1] shadow-[0_0.5rem_0_0_var(--color-composer)]",
          low && "approval-low",
          // reached by the keyboard they stand in their place, so the card scrolls to them whole
          under > 0 && "has-[button:focus-visible]:static",
          // the line's answers sit at its end, without the card's padding
          line && "ms-auto max-w-full pt-1.5 [&>div]:p-0 [&_[data-decision=deny]]:me-0 max-md:[&_[data-decision]]:px-2.5 max-md:[&_[data-always-allow]]:px-2.5 max-md:[&_[data-approval-actions]>div]:gap-1.5 max-md:[&_[data-approval-actions]_button]:text-[12px]",
        )}>
          {answers()}
        </div>
      )}
      {more && canAnswer && !covered && <MoreAnswers card={ref} />}
    </>
  );
  return (
    <div ref={ref} style={withdrawn ? { visibility: "hidden" } : undefined} tabIndex={!fallback ? -1 : undefined} data-inline-approval={message.id} data-tour="approval" className={conversationLine ? "w-full min-w-0 scroll-m-4" : embedded
      ? "w-full scroll-m-4 text-start focus-visible:outline-2 focus-visible:outline-focus"
      : "w-full max-w-[28rem] scroll-m-4 rounded-[20px] bg-composer pb-1 text-start ring-1 ring-composer-ring focus-visible:outline-2 focus-visible:outline-focus"}>
      {conversationLine ? (
        <div data-approval-buttons="" inert={seconds !== 0 && (!canAnswer || covered)}
          className={seconds !== 0 && !canAnswer ? "invisible [&:not([inert])]:visible" : undefined}>
          <ConversationApproval {...conversationLine} status={seconds === 0 ? t("approval.pill.expired") : conversationLine.status}
            actions={quick ? answers : undefined} sender={sender}>
            {detail}
          </ConversationApproval>
        </div>
      ) : detail}
    </div>
  );
}

const DAY_SECONDS = 86_400;
