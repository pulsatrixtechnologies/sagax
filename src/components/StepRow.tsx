// One step of a bot's work in the chat, drawn the way a reasoning line is
// in Claude or Cursor: quiet grey words in the interface font, no frame, a
// paler duration and a chevron that opens a readable detail underneath.
//
// Running: the words shimmer (the same sheen as "Thinking"). Done: nothing
// loud, no green check. Failed: the words turn a quiet danger colour.
// Every tool step, a folded run of steps, the turn digest and a bot's
// coordination receipts use this one row so the thread reads as one voice.
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";
import type { StepPhase } from "@/lib/step-label";

export function StepRow({
  label,
  keepLabel = false,
  target,
  extra,
  duration,
  phase = "done",
  icon,
  children,
  forceOpen = false,
  defaultOpen = false,
  ariaLabel,
  title,
  onActivate,
  testId,
  data,
  wide = false,
  quietChevron = false,
  tone,
  source,
  below,
  autoOpen,
  shimmer = phase === "running",
}: {
  label: string;
  /** the label is a status the person must read whole: the target alone is cut, after two lines */
  keepLabel?: boolean;
  /** what the step acted on, after the label in paler grey */
  target?: string;
  /** a small extra mark after the target (where the tool ran) */
  extra?: ReactNode;
  duration?: string;
  phase?: StepPhase;
  /** a discreet leading mark (a place, an avatar); none by default */
  icon?: ReactNode;
  /** the detail under the row. Absent: the row does not open. A function
   * renders only once the row is open. */
  children?: ReactNode | (() => ReactNode);
  /** a search hit inside: open, and stay open */
  forceOpen?: boolean;
  defaultOpen?: boolean;
  ariaLabel?: string;
  title?: string;
  /** a row that goes somewhere instead of opening (a receipt that opens a
   * conversation): shown with a side chevron */
  onActivate?: () => void;
  testId?: string;
  data?: Record<string, string | undefined>;
  /** the detail takes the column's width (messages), not a reading width */
  wide?: boolean;
  /** the chevron shows only on hover, focus or once open (the turn's line) */
  quietChevron?: boolean;
  tone?: "tool-call" | "tool-group";
  source?: string;
  below?: ReactNode;
  /** Open by default while the state calls for it, until explicitly toggled. */
  autoOpen?: boolean;
  shimmer?: boolean;
}) {
  const [choice, setOpen] = useState<boolean>();
  const open = choice ?? (forceOpen || defaultOpen || Boolean(autoOpen));
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const hadFocus = useRef(false);
  const [opened, setOpened] = useState(open);
  useLayoutEffect(() => {
    if (tone && open) setOpened(true);
    else if (hadFocus.current) {
      trigger.current?.focus({ preventScroll: true });
      hadFocus.current = false;
    }
  }, [open, tone]);
  useEffect(() => {
    if (forceOpen) setOpen(true);
  }, [forceOpen]);
  const detailId = useId();
  const durationId = tone && ariaLabel && duration ? `${detailId}-duration` : undefined;
  const expandable = children !== undefined && children !== null && !onActivate;
  const interactive = expandable || Boolean(onActivate);
  const details = (
    <>
      {(target || (tone === "tool-call" && extra)) && (
        <span data-step-target className={cn("min-w-0 shrink-[2] text-ink-tertiary", keepLabel ? "line-clamp-2 break-words" : "truncate")} title={title ?? target}>{target}{tone === "tool-call" && extra}</span>
      )}
      {source && <span data-step-source className="truncate rounded bg-hover px-1.5 text-[11px] leading-4 text-ink-secondary" title={source}>{source}</span>}
      {tone !== "tool-call" && extra}
      {duration && <span id={durationId} role={tone && phase === "running" ? "timer" : undefined} data-step-duration className="shrink-0 tabular-nums whitespace-nowrap text-ink-tertiary">{duration}</span>}
    </>
  );
  const tail = expandable ? (
    <ChevronDown
      size={13}
      aria-hidden="true"
      data-step-chevron
      data-quiet={quietChevron && !open ? "true" : undefined}
      className={cn(
        "shrink-0 text-ink-tertiary transition-[transform,opacity] duration-micro",
        open && "rotate-180",
        quietChevron && !open && "opacity-0 group-hover/step:opacity-70 group-focus-visible/step:opacity-70 touch:opacity-70",
      )}
    />
  ) : onActivate ? <ChevronRight size={13} aria-hidden="true" className="shrink-0 text-ink-tertiary" /> : null;
  // The toned rows place every piece themselves (the tool-call grid, the
  // tool group's own rule); the plain rows group the pieces so the label
  // stays whole and the chevron never wraps alone.
  const hasPieces = Boolean(target || source || extra || duration);
  // A plain row without pieces would leave the chevron alone on the next
  // line once the label fills this one (#10445): the last word carries it,
  // in one unbreakable piece, so it drops with the word when the line is full.
  const plainTail = !tone && !hasPieces && tail !== null;
  const trimmed = label.trimEnd();
  const lastSpace = plainTail ? trimmed.lastIndexOf(" ") : -1;
  const tailWithWord = lastSpace > 0;
  const labelBody = tailWithWord ? (
    <>
      {trimmed.slice(0, lastSpace)}{" "}
      <span className="whitespace-nowrap">
        {trimmed.slice(lastSpace + 1)}
        <span className="ms-1.5 inline-block align-top">{tail}</span>
      </span>
    </>
  ) : label;
  const mark = icon && <span className="flex shrink-0 items-center opacity-80" data-step-icon>{icon}</span>;
  const text = (
    <>
      {!keepLabel && mark}
      <span
        data-step-label
        className={cn(
          keepLabel ? "shrink-0 whitespace-nowrap" : "min-w-0 whitespace-normal break-words",
          shimmer && "thinking-shimmer",
          phase === "failed" && "text-danger/90",
        )}
        style={shimmer && !tone ? ({ "--sheen-period": "2000ms", "--sheen-delay": "0ms" } as CSSProperties) : undefined}
      >
        {labelBody}
        {shimmer && <span aria-hidden="true" className="thinking-sheen"><span data-text={label} /></span>}
      </span>
      {tone ? (
        <>
          {details}
          {tail}
        </>
      ) : hasPieces ? (
        // The details move as one piece, the chevron with them: when the row
        // is narrow the label stays whole and the target with its duration
        // drops to the next line, instead of the label splitting around them.
        <span data-step-details className="flex min-w-0 max-w-full items-center gap-1.5">{details}{tail}</span>
      ) : tailWithWord ? null : tail}
    </>
  );
  // A status read whole keeps its mark beside it: what it was about, on up to
  // two lines, starts under the words and never under the mark (#10174).
  const words = keepLabel ? (
    <>
      {mark && <span className="flex h-5 shrink-0 items-center">{mark}</span>}
      <span className="flex min-w-0 flex-1 flex-wrap items-start gap-x-1.5">{text}</span>
    </>
  ) : text;
  const rowClass = cn(
    "group/step flex w-full max-w-full min-w-0 items-start gap-1.5 rounded-md py-0.5 text-start text-[13px] leading-5 text-ink-secondary",
    !keepLabel && "flex-wrap",
    tone && "w-full gap-2 px-3 focus-visible:-outline-offset-2",
    tone === "tool-call" && "tool-call-line hover:bg-hover",
    tone === "tool-group" && "min-h-9 [&_[data-step-label]]:font-medium [&>svg]:ms-auto",
    interactive && "cursor-pointer hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
  );
  return (
    <div className="flex w-full min-w-0 max-w-full flex-col items-start" data-testid={testId} data-step-row data-step-tone={tone} data-phase={phase} {...data}>
      {interactive ? (
        <button
          type="button"
          ref={trigger}
          className={rowClass}
          title={title}
          aria-label={ariaLabel}
          aria-describedby={durationId}
          aria-expanded={expandable ? open : undefined}
          aria-controls={expandable && (tone || open) ? detailId : undefined}
          onClick={() => (onActivate ? onActivate() : setOpen(!open))}
        >
          {words}
        </button>
      ) : (
        <div className={rowClass} title={title} aria-label={ariaLabel} role={ariaLabel ? "group" : undefined}>{words}</div>
      )}
      {below}
      {expandable && tone && (
        <div
          id={detailId}
          ref={panel}
          data-step-detail
          inert={!open}
          aria-hidden={!open}
          onFocusCapture={() => { hadFocus.current = true; }}
          onBlurCapture={(event) => {
            if (event.relatedTarget && !panel.current?.contains(event.relatedTarget as Node)) hadFocus.current = false;
          }}
          className="tool-call-fold w-full min-w-0"
          data-open={open}
        >
          <div className="min-h-0 min-w-0 overflow-hidden">
            {(open || opened) && (typeof children === "function" ? children() : children)}
          </div>
        </div>
      )}
      {expandable && !tone && open && (
        <div id={detailId} data-step-detail className={cn("ms-1.5 mt-1 mb-1 border-s border-hairline/60 ps-3", wide ? "flex w-full flex-col gap-2 pe-1.5" : "w-[min(38rem,100%)]")}>
          {typeof children === "function" ? (children as () => ReactNode)() : children}
        </div>
      )}
    </div>
  );
}
