import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { CardMarkdown } from "./CardMarkdown";

/** A question longer than this is collapsed until the person opens it.
 * Short asks stay fully visible, with no extra control. */
export const EXPANDABLE_TEXT_LIMIT = 280;

export type ExpandableLines = 2 | 4;

/** The guess used where the text has no layout to measure (no window, a
 * unit render): past the limit, or past a few more lines than the clamp.
 * On screen the clamp's own overflow decides (`ExpandableText`). */
export function expandableTextIsLong(text: string, lines: ExpandableLines = 4): boolean {
  return text.length > (EXPANDABLE_TEXT_LIMIT * lines) / 4 || text.split("\n").length > lines + 2;
}

/** Collapsed text is clamped. Expanded text is the whole string: no clamp,
 * no max height, and no overflow clipping. Markdown draws its own line
 * breaks, so it keeps no pre-wrap (the renderer's newlines between blocks
 * would read as blank lines). */
export function expandableTextClass(expanded: boolean, lines: ExpandableLines = 4, markdown = false): string {
  const wrap = markdown ? "break-words" : "whitespace-pre-wrap break-words";
  if (expanded) return wrap;
  return cn(lines === 2 ? "line-clamp-2" : "line-clamp-4", wrap);
}

const CONTROL = {
  accent: "mt-1 text-[12.5px] font-medium text-accent hover:underline",
  // The reference's quiet "Afficher plus" (docs/design/ux-reference-grokbot-cursor.md):
  // grey, small, darker on hover, no underline.
  quiet: "mt-0.5 text-[12px] leading-4 text-ink-secondary transition-colors hover:text-ink",
} as const;

// A native clamp can put its ellipsis immediately after a full stop.
// Measure the folded quote in its own font and width, including soft wraps.
// It ends on a whole word, and keeps the mark that closes it.
function foldedQuote(el: HTMLElement, text: string, lines: number) {
  const closing = /\s?[»”"]$/u.exec(text)?.[0] ?? "";
  const ending = (part: string) => part.replace(/[.…。\s]+$/u, "") + "…" + closing;
  if (!el.clientHeight) {
    const rows = text.split("\n", lines + 1);
    return rows.length > lines ? ending(rows.slice(0, lines).join("\n")) : undefined;
  }
  const probe = el.cloneNode(false) as HTMLElement;
  Object.assign(probe.style, { position: "absolute", visibility: "hidden", width: getComputedStyle(el).width });
  el.after(probe);
  try {
    const fits = (part: string) => {
      probe.textContent = part;
      return probe.scrollHeight <= probe.clientHeight + 1;
    };
    if (fits(text)) return;
    let low = 0;
    let high = text.length;
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2);
      if (fits(ending(text.slice(0, mid)))) low = mid;
      else high = mid;
    }
    const part = text.slice(0, low).replace(/[\uD800-\uDBFF]$/, "");
    // the word the cut falls in is left out, when a space of its last line says where it starts
    return ending(/^\s/u.test(text.slice(low)) ? part : part.replace(/([^\n«“]\s)\S{1,30}$/u, "$1"));
  } finally {
    probe.remove();
  }
}

/** Long text folded to `lines` lines with an ellipsis and one control under
 * it ("Show full question" / "Show less" by default). Text that fits shows
 * no control: on screen the clamp's overflow is measured, so the control
 * appears exactly when something is hidden. `expanded` and `onToggle` make
 * the fold controlled, for a caller that draws the open text elsewhere
 * (an exchange's subject unfolds into the scrolling transcript, #4043).
 * `markdown`: the text is a bot's words on a card, drawn by the chat's own
 * renderer (CardMarkdown, M-20261119-045), folded the same way. */
export function ExpandableText({
  text,
  className,
  lines = 4,
  expanded: controlled,
  onToggle,
  moreLabel,
  quoted = false,
  lessLabel,
  tone = "accent",
  testId,
  markdown = false,
  draftId,
}: {
  text: string;
  className?: string;
  lines?: ExpandableLines;
  expanded?: boolean;
  onToggle?: (expanded: boolean) => void;
  moreLabel?: string;
  quoted?: boolean;
  lessLabel?: string;
  tone?: keyof typeof CONTROL;
  testId?: string;
  markdown?: boolean;
  /** the composer a record chip's "Ask" writes in (markdown only) */
  draftId?: string;
}) {
  const [own, setOwn] = useState(false);
  const expanded = controlled ?? own;
  const ref = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<string>();
  const [overflows, setOverflows] = useState(() => expandableTextIsLong(text, lines));
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    const measure = () => {
      if (quoted) {
        const folded = foldedQuote(el, text, lines);
        setPreview(folded);
        setOverflows(folded !== undefined || (!el.clientHeight && expandableTextIsLong(text, lines)));
        return;
      }
      // No layout (a unit render): keep the guess.
      if (el.clientHeight === 0) {
        setOverflows(expandableTextIsLong(text, lines));
        return;
      }
      setOverflows(el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, lines, expanded, quoted]);
  // Open text was folded before, so it always offers to fold back.
  const long = expanded || overflows;
  const toggle = () => {
    const next = !expanded;
    if (controlled === undefined) setOwn(next);
    onToggle?.(next);
  };
  return (
    <div data-testid={testId} data-expandable={long ? (expanded ? "open" : "folded") : undefined}>
      <div ref={ref} className={cn(className, expandableTextClass(expanded, lines, markdown))}>
        {markdown ? <CardMarkdown text={text} draftId={draftId} /> : quoted && !expanded ? preview ?? text : text}
      </div>
      {long && (
        <button
          type="button"
          aria-expanded={expanded}
          data-expandable-toggle=""
          onClick={(event) => {
            event.stopPropagation();
            toggle();
          }}
          className={CONTROL[tone]}
        >
          {expanded ? (lessLabel ?? t("question.showLess")) : (moreLabel ?? t("question.showFull"))}
        </button>
      )}
    </div>
  );
}
