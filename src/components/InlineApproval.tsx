import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Timer } from "lucide-react";
import { approvalSurfaceKey, reserveApproval, reopenApproval, settleApproval, useApprovalLocations, useApprovalSurface, useModalOverlayCovered } from "@/lib/approval-visibility";
import { cn } from "@/lib/cn";
import { activeLocale, t } from "@/lib/i18n";
import { approvalTimeLeft } from "@/lib/approval-expiry";
import type { Bot } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { CardCloseButton } from "./AskCard";
import { PendingApprovalActions, PendingApprovalPanel, type Pending } from "./PendingApproval";
import { heldXDraftOf, XHeldDraft } from "./XHeldDraft";

/** #10228: a floating copy this narrow is a phone card: the three answers
 * list one per row, Allow once on top. A box that measured nothing (the
 * test DOM has no layout) is not narrow. */
const FLOAT_PHONE_MAX = 420;

function useFloatingPhoneWidth(active: boolean, ref: RefObject<HTMLDivElement | null>) {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    if (!active) {
      setNarrow(false);
      return;
    }
    const node = ref.current;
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
  }, [active, ref]);
  return narrow;
}

export function InlineApproval({ pending, threadId, bot, askerName, groupId, conversationBotId, fallback, embedded = false }: {
  pending: Pending;
  threadId: string;
  bot?: Pick<Bot, "id" | "name" | "allowedRecipients">;
  askerName?: string;
  groupId?: string;
  conversationBotId?: string;
  fallback?: { cancel: () => void; source: HTMLDivElement };
  /** Drawn inside the one floating surface, which already owns the fill and the edge. */
  embedded?: boolean;
}) {
  const { message } = pending;
  const dispatch = useStoreDispatch();
  const ref = useRef<HTMLDivElement>(null);
  const key = approvalSurfaceKey(message, pending.threadId ?? threadId);
  const { locations, staticMarkup } = useApprovalLocations();
  const covered = useModalOverlayCovered();
  const surface = fallback?.source ?? ref.current;
  // Keep the scroll target and its geometry while the reminder owns this request.
  const withdrawn = !fallback && locations.get(key)?.fallback;
  const canAnswer = staticMarkup || Boolean(surface && locations.get(key)?.element === surface);
  const reserve = () => {
    const current = fallback?.source ?? ref.current;
    return current ? reserveApproval(key, current) : false;
  };
  const settle = () => settleApproval(key);
  const decided = () => {
    if (!reserve()) return false;
    settle();
    return true;
  };
  const failed = () => reopenApproval(key);
  const [now, setNow] = useState(Date.now);
  const allowFirst = useFloatingPhoneWidth(Boolean(fallback), ref);
  const deadline = message.card?.expiresAt;
  const seconds = deadline === undefined ? undefined : Math.max(0, Math.ceil((deadline - now) / 1000));
  useApprovalSurface(ref, fallback || seconds === 0 ? [] : [key], false);
  useEffect(() => {
    if (deadline === undefined || seconds === 0) return;
    // a delay read in days changes at most once a minute here
    const timer = setTimeout(() => setNow(Date.now()), Math.min(seconds !== undefined && seconds > DAY_SECONDS ? 60_000 : 1000, Math.max(0, deadline - Date.now())));
    return () => clearTimeout(timer);
  }, [deadline, seconds, now]);
  const requestId = message.card?.approvalOrigin?.requestId ?? pending.requestId;
  const askedIn = pending.threadId ?? threadId;
  const stop = fallback?.cancel ?? (() => {
    if (groupId) dispatch({ type: "interruptGroup", groupId, threadId: askedIn });
    else if (bot || conversationBotId) dispatch({ type: "interrupt", botId: bot?.id ?? conversationBotId!, threadId: askedIn });
  });
  // Out of reach with the answers, but its place on the title row is kept: a
  // copy whose title wraps to one line less while the other copy has the card
  // hands it back and forth at each frame.
  const skip = seconds !== 0 && !message.card?.adminApproval && (
    <div inert={!canAnswer} className={cn("flex shrink-0", !canAnswer && "invisible")}>
      <CardCloseButton label={t("waitingCard.skipAria")} onClick={() => dispatch({ type: "skipCard", threadId: askedIn, requestId, tool: true })} />
    </div>
  );
  return (
    <div ref={ref} style={withdrawn ? { visibility: "hidden" } : undefined} tabIndex={!fallback ? -1 : undefined} data-inline-approval={message.id} data-tour="approval" className={embedded
      ? "w-full scroll-m-4 text-start focus-visible:outline-2 focus-visible:outline-focus"
      : "w-full max-w-[28rem] scroll-m-4 rounded-[20px] bg-composer pb-1 text-start ring-1 ring-composer-ring focus-visible:outline-2 focus-visible:outline-focus"}>
      <PendingApprovalPanel inline pending={pending} count={1} index={0} bot={bot} askerName={askerName} controls={skip} />
      {deadline !== undefined && seconds !== undefined && (
        <div className="mt-2 flex items-center gap-1.5 px-4 text-[12px] text-ink-secondary">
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
        <div data-approval-buttons="" inert={!canAnswer || covered} className={cn(
          !canAnswer && "invisible [&:not([inert])]:visible",
          // over the composer the card scrolls: its answers stay at its foot
          fallback && "approval-float-fill sticky bottom-0 z-[1] shadow-[0_0.5rem_0_0_var(--color-composer)]",
        )}>
          {heldXDraftOf(message)
            ? <div className="px-4 pb-3 pt-2"><XHeldDraft message={message} threadId={askedIn} requestId={requestId} onDecided={decided} onDecideFailed={failed} /></div>
            : <PendingApprovalActions variant="inline" active={canAnswer} allowFirst={allowFirst} pending={pending} threadId={threadId} bot={bot} onCancelTurn={stop} onDecided={decided} onDecideFailed={failed} ruleDecision={{ reserve, settle, release: failed }} />}
        </div>
      )}
    </div>
  );
}

const DAY_SECONDS = 86_400;
