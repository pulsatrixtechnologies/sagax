import { useLayoutEffect, useMemo, useState, type ReactNode, type Ref } from "react";
import { restsAtEnd, stripCleared } from "@/lib/approval-visibility";
import { useChatComposerShellClass } from "@/lib/chat-bubble-width";
import { cn } from "@/lib/cn";
import { TRANSCRIPT_GAP, useMeasuredHeight } from "@/lib/composer-dock";

/** Lives at the top of the dock. Its scrollport stops within the pane even
 * when the composer grows or the window is short. Leave room for the
 * header and a visible row when possible, with enough scrollport to read
 * and answer in a short pane. Where that is too little to read a whole request
 * (RequestText), the card stands over the composer until the request is
 * closed or answered (styles.css). */
export function ComposerWaitingOverlay({ targetRef, children }: { targetRef: Ref<HTMLDivElement>; children?: ReactNode }) {
  const shellClass = useChatComposerShellClass();
  return (
    <div
      ref={targetRef}
      data-composer-waiting-overlay=""
      className={cn(shellClass, "pointer-events-none absolute inset-x-0 bottom-full z-[1] flex max-h-[max(8rem,calc(100cqh_-_100%_-_6rem))] flex-col pb-0 [&>section]:pointer-events-auto [&>section]:min-h-0 [&>section]:shrink-[999]")}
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

/** A card that waits in the thread is never left under the strip (#8533).
 * The strip floats over the transcript without moving it, and its room is
 * the spacer each view keeps after its log: that one reserve, never a second
 * pad. When the strip grows over a card the reader still answers in the
 * thread, the pane moves by what covers the card, inside that room, and by
 * no more. Only for a reader at the end of the conversation; with no such
 * card, or for a reader who scrolled away, nothing moves. */
export function useWaitingCardsClear(
  scrollRef: { readonly current: HTMLElement | null },
  overlay: { target: HTMLElement | null; height: number },
): void {
  const { target, height } = overlay;
  useLayoutEffect(() => {
    if (!target) return;
    const pane = scrollRef.current;
    if (pane && height && restsAtEnd(pane)) clearLastCard(pane, target, height);
    stripCleared(target, height);
  }, [scrollRef, target, height]);
}

function clearLastCard(pane: HTMLElement, strip: HTMLElement, height: number) {
  const asks = pane.querySelectorAll<HTMLElement>("[data-inline-approval] [data-approval-buttons]:not([inert])");
  const card = asks[asks.length - 1]?.closest<HTMLElement>("[data-inline-approval]");
  if (!card) return;
  const gap = parseFloat(TRANSCRIPT_GAP) * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
  const under = card.getBoundingClientRect().bottom + gap - strip.getBoundingClientRect().top;
  if (under > 0) pane.scrollTop += Math.min(under, height);
}
