import { useLayoutEffect, useMemo, useState, type ReactNode, type Ref, type RefObject } from "react";
import { useChatComposerShellClass } from "@/lib/chat-bubble-width";
import { cn } from "@/lib/cn";
import { TRANSCRIPT_GAP, useMeasuredHeight } from "@/lib/composer-dock";

/** Lives at the top of the dock. Its scrollport stops within the pane even
 * when the composer grows or the window is short. Leave room for the
 * header and a visible row when possible, with enough scrollport to read
 * and answer in a short pane. */
export function ComposerWaitingOverlay({ targetRef, children }: { targetRef: Ref<HTMLDivElement>; children?: ReactNode }) {
  const shellClass = useChatComposerShellClass();
  return (
    <div
      ref={targetRef}
      data-composer-waiting-overlay=""
      className={cn(shellClass, "pointer-events-none absolute inset-x-0 bottom-full z-[1] flex max-h-[max(8rem,calc(100cqh_-_100%_-_6rem))] flex-col pb-0 [&>section]:pointer-events-auto [&>section]:min-h-0")}
    >
      {children}
    </div>
  );
}

export function useComposerWaitingOverlay() {
  const [target, targetRef] = useState<HTMLDivElement | null>(null);
  const ref = useMemo(() => ({ current: target }), [target]);
  const height = useMeasuredHeight(ref, target !== null);
  return { target, targetRef, height };
}

/** A card that waits in the thread is never left under the strip (#8393).
 * The strip floats over the transcript without moving it (#7035), and its
 * room is the spacer each view keeps after its log: that one reserve, never a
 * second pad. When the strip grows over a card the reader still answers in
 * the thread, the pane moves by what covers the card, inside that room, and
 * by no more. Only for a reader who follows the end; with no such card, or
 * for a reader who scrolled away, nothing moves. */
export function useWaitingCardsClear(
  scrollRef: RefObject<HTMLElement | null>,
  following: boolean,
  overlay: { target: HTMLElement | null; height: number },
): void {
  const { target, height } = overlay;
  useLayoutEffect(() => {
    const pane = scrollRef.current;
    if (!pane || !target || !height || !following) return;
    const asks = pane.querySelectorAll<HTMLElement>("[data-inline-approval] [data-approval-buttons]:not([inert])");
    const card = asks[asks.length - 1]?.closest<HTMLElement>("[data-inline-approval]");
    if (!card) return;
    const gap = parseFloat(TRANSCRIPT_GAP) * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
    const under = card.getBoundingClientRect().bottom + gap - target.getBoundingClientRect().top;
    if (under > 0) pane.scrollTop += Math.min(under, height);
    // `following` is read, not watched: turning follow on never moves the pane
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollRef, target, height]);
}
