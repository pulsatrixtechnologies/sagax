// Chromed code block for rendered markdown. A file name from the fence
// (title="…") heads the block, otherwise the language does. Copy and wrap
// stay on the header; save lives in the block menu so a narrow bubble does
// not crush the language chip. Rows are numbered, and {9-12} marks lines.
import { BlockActions } from "./BlockActions";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Check, ChevronDown, ChevronUp, Copy, Download, FileCode2, MoreHorizontal, SlidersHorizontal, WrapText, X } from "lucide-react";
import { highlightFence, HIGHLIGHT_MAX_CHARS } from "./chat-code-highlight";
import { useCopyFeedback } from "@/lib/copy-text";
import { nearScreenNow, whenNearScreen } from "@/lib/on-screen";
import { MOTION_MS, prefersReducedMotion } from "@/lib/motion";
import {
  countLines,
  decorateCodeLines,
  downloadSnippetFile,
  formatLineCount,
  getLanguageDisplayName,
  hash,
  snippetDownloadName,
} from "../lib/code-block";
import { cn } from "@/lib/cn";
import { AnchoredMenu, useAnchoredDismiss } from "./AnchoredMenu";
import { MENU_ROW, MENU_SURFACE, MenuGlyph } from "./menu-look";
import { t } from "../lib/i18n";

// Highlighted code, so revisiting a thread does not re-tokenize settled
// blocks. Keys are content hashes. The two-theme HTML is about 20 to 28
// times the size of the code, so the cache is bounded by size as well as by
// count. Past either bound the oldest go first.
const highlightCache = new Map<string, string>();
export const HIGHLIGHT_CACHE_MAX = 200;
// about 4 MB of HTML, counted in characters; 200 typical snippets take ~1 MB
export const HIGHLIGHT_CACHE_MAX_CHARS = 4 * 1024 * 1024;

function rememberHighlight(key: string, html: string) {
  // one block bigger than the whole bound would only push everything else out
  if (html.length > HIGHLIGHT_CACHE_MAX_CHARS) return;
  highlightCache.set(key, html);
  let chars = 0;
  for (const cached of highlightCache.values()) chars += cached.length;
  for (const [oldest, oldestHtml] of highlightCache) {
    if (highlightCache.size <= HIGHLIGHT_CACHE_MAX && chars <= HIGHLIGHT_CACHE_MAX_CHARS) break;
    highlightCache.delete(oldest);
    chars -= oldestHtml.length;
  }
}

const highlightKey = (lang: string, code: string) => `${lang}:${hash(code)}`;

/** Colourings being made, by key: a block that asks for one already under way waits on it instead of tokenizing again. */
const colouring = new Map<string, Promise<string>>();
function colour(key: string, code: string, lang: string): Promise<string> {
  const under = colouring.get(key);
  if (under) return under;
  const made = highlightFence(code, lang).then((html) => {
    rememberHighlight(key, html);
    return html;
  }).finally(() => colouring.delete(key));
  colouring.set(key, made);
  return made;
}

/** Colourings waiting for the page to be idle, one per idle period, in the order their blocks mounted. */
const idleColouring: Array<{ key: string; code: string; lang: string; done: (html: string) => void }> = [];
let idleColouringRuns = false;
/** A job is a tokenizing pass (and, the first time, a grammar): it starts only in an idle period this long, so it
 * never holds up a frame of the scroll or a chat switch's answer. A shorter one waits for the next. */
const IDLE_COLOURING_MIN_MS = 10;
function nextIdleColouring() {
  if (idleColouring.length === 0) {
    idleColouringRuns = false;
    return;
  }
  const run = (deadline?: IdleDeadline) => {
    if (deadline && deadline.timeRemaining() < IDLE_COLOURING_MIN_MS) {
      requestIdleCallback(run);
      return;
    }
    const job = idleColouring.shift();
    if (!job) {
      idleColouringRuns = false;
      return;
    }
    const cached = highlightCache.get(job.key);
    if (cached) {
      job.done(cached);
      return nextIdleColouring();
    }
    // unknown language or shiki failed: the plain rows stay
    void colour(job.key, job.code, job.lang).then(job.done, () => {}).finally(nextIdleColouring);
  };
  if (typeof requestIdleCallback === "function") requestIdleCallback(run);
  else setTimeout(run, 50);
}
/**
 * Colours a block that mounted away from the screen (a row drawn ahead of the scroll) while the page is idle, one
 * block per idle period: scrolling a long chat then swaps in markup already made instead of loading the highlighter
 * and tokenizing every block of the rows it brings, in one stretch. Returns the cancel, for a block that unmounts
 * or comes near the screen first.
 */
function colourWhenIdle(key: string, code: string, lang: string, done: (html: string) => void): () => void {
  const job = { key, code, lang, done };
  idleColouring.push(job);
  if (!idleColouringRuns) {
    idleColouringRuns = true;
    nextIdleColouring();
  }
  return () => {
    const at = idleColouring.indexOf(job);
    if (at >= 0) idleColouring.splice(at, 1);
  };
}

// Code blocks longer than this fold behind a "Show all" button.
export const CODE_COLLAPSE_LINES = 30;
/** A block inside a chat bubble folds sooner, so the reply stays on screen. */
export const CODE_BUBBLE_COLLAPSE_LINES = 16;

/** Props for the {@link CodeBlock} component. */
export interface CodeBlockProps {
  /** Source code snippet to display. */
  code: string;
  /** Language identifier from markdown fence, e.g. "ts", "python". */
  lang: string;
  /** File name from the fence info `title="…"`. Absent: the language stands alone. */
  title?: string;
  /** 1-based lines named by the fence info `{9-12}`. */
  highlightedLines?: readonly number[];
  /** Fold after this many lines. A chat bubble passes 16; other surfaces keep 30. */
  collapseAfter?: number;
}

const CODE_ACTION = "inline-flex h-6 shrink-0 items-center gap-1 rounded px-1.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 @max-[28rem]/codeblock:size-8 @max-[28rem]/codeblock:justify-center @max-[28rem]/codeblock:px-0";
/** Button text follows the block, not the window: a narrow bubble was squeezing the language chip under the wrap label.
 * The query container is the header. A size container on the block itself collapses inside a fit-content bubble. */
const CODE_ACTION_LABEL = "hidden @min-[28rem]/codeblock:inline";

function CodeBlockMenu({ onSave }: { onSave: () => void }) {
  "use memo";
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useAnchoredDismiss(open, anchor, menu, () => setOpen(false));
  return (
    <div data-block-part="" className="relative" ref={anchor}>
      <button
        type="button"
        data-code-more=""
        className={cn(CODE_ACTION, "text-ink-secondary hover:bg-raised hover:text-ink")}
        aria-label={t("chat.moreMenu.aria")}
        title={t("chat.moreMenu.aria")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <MoreHorizontal size={14} aria-hidden="true" />
      </button>
      {open && (
        <AnchoredMenu anchor={anchor} menuRef={menu} role="menu" aria-label={t("chat.moreMenu.aria")} className={cn(MENU_SURFACE, "min-w-44")}>
          <button
            type="button"
            role="menuitem"
            className={MENU_ROW}
            data-code-save=""
            aria-label={t("chatMarkdown.downloadSnippet")}
            title={t("chatMarkdown.downloadSnippet")}
            onClick={() => { setOpen(false); onSave(); }}
          >
            <MenuGlyph><Download size={16} /></MenuGlyph>
            {t("common.save")}
          </button>
        </AnchoredMenu>
      )}
    </div>
  );
}

export function CodeBlock({ code, lang, title, highlightedLines, collapseAfter = CODE_COLLAPSE_LINES }: CodeBlockProps) {
  "use memo";
  // a block highlighted before (revisiting a thread) paints highlighted in
  // its first frame instead of plain first and highlighted after the effect
  const highlightable = code.length <= HIGHLIGHT_MAX_CHARS;
  const [html, setHtml] = useState<string | null>(() => highlightable ? highlightCache.get(highlightKey(lang, code)) ?? null : null);
  const markKey = (highlightedLines ?? []).join(",");
  // React compares dangerouslySetInnerHTML by identity: a fresh object each
  // render would rebuild the highlighted DOM on every re-render
  const markup = useMemo(() => {
    if (!html) return null;
    const marks = markKey ? markKey.split(",").map(Number) : [];
    return { __html: decorateCodeLines(html, marks) };
  }, [html, markKey]);
  const { state: copied, copy } = useCopyFeedback(code);
  const lineCount = countLines(code);
  const [wrapOverride, setWrapOverride] = useState<boolean>();
  const wrapLines = wrapOverride ?? (lineCount === 1 && code.length > 80);
  const [expanded, setExpanded] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const foldBody = useRef<HTMLDivElement>(null);
  const foldTimer = useRef(0);

  useEffect(() => {
    // a block too big to highlight keeps the plain rows
    if (!highlightable) return setHtml(null);
    const key = highlightKey(lang, code);
    const cached = highlightCache.get(key);
    if (cached) return setHtml(cached);
    let alive = true;
    const show = (out: string) => {
      if (alive) setHtml(out);
    };
    const colourNow = () => {
      /* unknown language or shiki failed: the plain rows stay */
      void colour(key, code, lang || "text").then(show, () => {});
    };
    // On screen or close to it: now. Mounted ahead of the scroll: while the page is idle, or the moment it comes near.
    const block = frame.current;
    // Transcript rows mount in batches during scrolling. Let the shared
    // observer deliver proximity after layout instead of forcing it per row.
    const observe = block?.closest("[data-transcript-viewport]") && typeof IntersectionObserver !== "undefined";
    if (!block || (!observe && nearScreenNow(block))) {
      colourNow();
      return () => {
        alive = false;
      };
    }
    const cancelIdle = colourWhenIdle(key, code, lang || "text", (out) => {
      cancelNear();
      show(out);
    });
    const cancelNear = whenNearScreen(block, () => {
      cancelIdle();
      colourNow();
    });
    return () => {
      alive = false;
      cancelIdle();
      cancelNear();
    };
  }, [code, lang, highlightable]);

  const download = () => {
    downloadSnippetFile(snippetDownloadName(title, lang), code);
  };

  const revealTools = useInterfaceLayout().richBlockTools === "reveal" && !title;
  const displayLanguage = getLanguageDisplayName(lang);
  const marks = useMemo(() => new Set(markKey ? markKey.split(",").map(Number) : []), [markKey]);
  const lines = lineCount === 0 ? [] : code.split(/\r\n|\r|\n/);
  // a long output folds to its first screenful
  const collapsible = lineCount > collapseAfter;
  const folded = collapsible && !expanded;
  const gutter = { "--code-gutter": `${Math.max(2, String(Math.max(lineCount, 1)).length) + 1}ch` } as CSSProperties;
  const fenceClass = cn(
    "code-fence text-[12px] leading-[18px]",
    wrapLines ? "is-wrap overflow-x-hidden" : "overflow-x-auto",
  );

  // Code reads left-to-right whatever language surrounds it, so the block pins
  // its own direction rather than inheriting the message's.
  return (
    <div ref={frame} dir="ltr" data-code-block="" data-reveal-tools={revealTools ? "code" : undefined} className="my-2 min-w-0 max-w-full overflow-hidden rounded-lg border border-hairline/40 bg-inset">
      {/* #10175: a query container has no width of its own, so a reply that
          shrinks to its content took the code's width and cut the label and
          the tools of a short block. The intrinsic width gives them room. */}
      <div data-block-tools="" className="@container/codeblock flex w-full min-w-0 flex-nowrap items-center justify-between gap-2 border-b border-hairline/30 bg-raised/30 px-2.5 py-1 text-xs [contain-intrinsic-inline-size:22rem]">
        <div data-block-part="" data-block-label="" className="flex min-w-0 flex-1 items-center gap-2">
          {title ? (
            <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-ink">
              <FileCode2 size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
              <span className="min-w-0 truncate font-mono" title={title} data-code-file="">{title}</span>
            </span>
          ) : (
            <span title={displayLanguage} className="min-w-0 truncate rounded border border-hairline/40 bg-raised px-1.5 py-0.5 text-[11px] font-medium tracking-wide text-ink select-none">
              {displayLanguage}
            </span>
          )}
          {lineCount > 0 && (
            <span className={cn(
              "shrink-0 whitespace-nowrap text-[11px] text-ink-secondary select-none",
              title ? "hidden @min-[28rem]/codeblock:inline" : "@max-[20rem]/codeblock:hidden",
            )}>
              {title ? `${displayLanguage} · ${formatLineCount(lineCount)}` : formatLineCount(lineCount)}
            </span>
          )}
        </div>
        <div data-code-actions="" className="flex shrink-0 items-center gap-1 whitespace-nowrap">
          <BlockActions zone={title ? undefined : "codeTools"}>
            <button key="wrap"
              type="button"
              data-block-part=""
              onClick={() => setWrapOverride(!wrapLines)}
              className={cn(CODE_ACTION, wrapLines ? "bg-accent/15 font-medium text-accent" : "text-ink-secondary hover:bg-raised hover:text-ink")}
              title={wrapLines ? t("chatMarkdown.wrapOff") : t("chatMarkdown.wrapOn")}
              aria-label={wrapLines ? t("chatMarkdown.wrapOff") : t("chatMarkdown.wrapOn")}
              aria-pressed={wrapLines}
            >
              <WrapText size={12} aria-hidden="true" />
              <span className={CODE_ACTION_LABEL}>{wrapLines ? t("chatMarkdown.unwrap") : t("chatMarkdown.wrap")}</span>
            </button>
            <button key="copy"
              type="button"
              data-code-copy=""
              onClick={copy}
              className={cn(CODE_ACTION, "text-ink-secondary hover:bg-raised hover:text-ink")}
              title={copied === "copied" ? t("chatMarkdown.copiedClipboard") : copied === "failed" ? t("common.copyFailed") : t("chatMarkdown.copyCode")}
              aria-label={copied === "copied" ? t("chatMarkdown.codeCopiedAria") : copied === "failed" ? t("common.copyFailed") : t("chatMarkdown.copyCodeAria")}
            >
              {copied === "failed" ? (
                <>
                  <X size={12} className="text-danger" aria-hidden="true" />
                  <span className={cn(CODE_ACTION_LABEL, "font-medium text-danger")}>{t("common.copyFailed")}</span>
                </>
              ) : copied === "copied" ? (
                <>
                  <Check size={12} className="text-success" aria-hidden="true" />
                  <span className={cn(CODE_ACTION_LABEL, "font-medium text-success")}>{t("chatMarkdown.copied")}</span>
                </>
              ) : (
                <>
                  <Copy size={12} aria-hidden="true" />
                  <span className={CODE_ACTION_LABEL}>{t("chat.copy")}</span>
                </>
              )}
            </button>
            <CodeBlockMenu key="more" onSave={download} />
          </BlockActions>
        </div>
      </div>
      {revealTools && <span data-block-reveal="" aria-hidden="true"><SlidersHorizontal size={14} /></span>}
      {/* Padding sits outside the fold, so 18rem is sixteen 18px rows. */}
      <div data-code-body="" className="py-2">
        <div
          ref={foldBody}
          className={cn(
            "relative",
            collapsible && "overflow-hidden transition-[max-height] duration-ui ease-out-quint",
            folded && (collapseAfter <= CODE_BUBBLE_COLLAPSE_LINES ? "max-h-[18rem]" : "max-h-[22rem]"),
          )}
        >
          {markup ? (
            <div
              className={cn(fenceClass, "[&_pre]:m-0 [&_pre]:!bg-transparent [&_pre]:!p-0 [&_code]:!p-0")}
              style={gutter}
              dangerouslySetInnerHTML={markup}
            />
          ) : (
            <pre className={cn(fenceClass, "m-0 text-ink")} style={gutter}>
              {lines.map((line, index) => {
                const number = index + 1;
                return (
                  <span key={number} className={marks.has(number) ? "line hl" : "line"} data-line={number}>
                    <span className="code-gutter" aria-hidden="true">{number}</span>
                    {line.length > 0 ? line : " "}
                  </span>
                );
              })}
            </pre>
          )}
          {folded && <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-inset to-transparent" />}
        </div>
      </div>
      {collapsible && (
        <button
          type="button"
          onClick={() => {
            const node = foldBody.current;
            if (node && !prefersReducedMotion()) {
              const cap = collapseAfter <= CODE_BUBBLE_COLLAPSE_LINES ? "18rem" : "22rem";
              const full = `${node.scrollHeight}px`;
              node.style.maxHeight = folded ? cap : full;
              requestAnimationFrame(() => {
                node.style.maxHeight = folded ? full : cap;
              });
              window.clearTimeout(foldTimer.current);
              foldTimer.current = window.setTimeout(() => {
                node.style.maxHeight = "";
              }, MOTION_MS.ui);
            }
            setExpanded((value) => !value);
          }}
          aria-expanded={expanded}
          className="flex w-full items-center justify-center gap-1 border-t border-hairline/30 bg-raised/20 px-3 py-1.5 text-[11.5px] text-ink-secondary hover:bg-raised/50 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60"
        >
          {expanded ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
          {expanded ? t("rich.code.collapse") : t("rich.code.expand", { count: lineCount })}
        </button>
      )}
    </div>
  );
}
