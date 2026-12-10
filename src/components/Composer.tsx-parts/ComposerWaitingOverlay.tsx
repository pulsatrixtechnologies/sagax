import { useMemo, useState, type ReactNode, type Ref } from "react";
import { useChatComposerShellClass } from "@/lib/chat-bubble-width";
import { cn } from "@/lib/cn";
import { useMeasuredHeight } from "@/lib/composer-dock";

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
