// A preview card that floats above a link in a bot reply. It opens when the
// pointer rests on the link, on keyboard focus, or on a long press, and
// shows what the app knows about the link without fetching it. Copy on the
// card writes the whole address without opening the link. Tab from the
// focused link reaches that control. HoverCard is
// also the mechanics of the bot library's files and of record cards
// (RecordLink.tsx), which ask for its optional intent, pin, warm switch and
// motion.
//
// Parts of the hover card behavior and motion (warm switch, pointer-rest
// intent, Escape keeping a dismissed card closed, grow-from-the-anchor
// entrance) are adapted from Arc, Copyright (c) 2026 Elia Kuratli, used under
// the MIT License (third_party/arc-library/LICENSE).
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { morphRecordSwitch } from "@/lib/morph-transition";
import { MOTION_MS } from "@/lib/motion";
import { createPortal } from "react-dom";
import { ArrowUpRight, Check, CircleDot, Copy, GitCommitHorizontal, GitBranch, GitPullRequest, Globe, Hash, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { useCopyFeedback } from "@/lib/copy-text";
import { t } from "@/lib/i18n";
import { useMenuMotion } from "@/components/MenuMotion";
import { githubRefLabel, type GithubRef, type GithubRefKind } from "@/lib/github-refs";
import { LONG_PRESS_MS, LONG_PRESS_SLOP_PX } from "@/lib/long-press";

export const HOVER_OPEN_DELAY_MS = 300;
/** time to move the pointer from the link into the card */
export const HOVER_CLOSE_GRACE_MS = 150;
const GAP = 8;
const EDGE = 8;

type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number };

/** Above the link and centered on it, inside the window. Below when there
 * is no room above. */
export function placeCard(anchor: Box, card: { width: number; height: number }, view: { width: number; height: number }) {
  const maxLeft = Math.max(EDGE, view.width - card.width - EDGE);
  const left = Math.min(maxLeft, Math.max(EDGE, anchor.left + anchor.width / 2 - card.width / 2));
  const above = anchor.top - GAP - card.height;
  if (above >= EDGE) return { left, top: above, side: "above" as const };
  const below = anchor.bottom + GAP;
  return { left, top: Math.max(EDGE, Math.min(below, view.height - card.height - EDGE)), side: "below" as const };
}

export const GITHUB_REF_ICONS: Record<GithubRefKind, typeof GitPullRequest> = {
  pull: GitPullRequest,
  issue: CircleDot,
  commit: GitCommitHorizontal,
  ref: Hash,
};

function hostOf(url: URL): string {
  return url.hostname.replace(/^www\./i, "");
}

function pathOf(url: URL): string {
  const rest = `${url.pathname === "/" ? "" : url.pathname}${url.search}${url.hash}`;
  try {
    return decodeURI(rest);
  } catch {
    return rest;
  }
}

/** Copies the whole address. The link itself opens on click, and a selection
 * stops at a slash, a dot or a dash, so this is the way to take the address. */
function CopyLinkAction({ href }: { href: string }) {
  const { state, copy } = useCopyFeedback(href);
  const failed = state === "failed";
  const copied = state === "copied";
  const label = t(copied ? "chatMarkdown.copied" : failed ? "common.copyFailed" : "task.copyLink");
  const Icon = copied ? Check : failed ? X : Copy;
  return (
    <button
      type="button"
      data-copy-link=""
      data-hover-card-first=""
      onClick={copy}
      aria-label={label}
      className="mt-3 flex w-full items-center gap-2 rounded-2xl px-1 py-1 text-[13px] leading-5 text-ink-secondary transition-colors hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
    >
      <Icon size={14} aria-hidden="true" className={cn("shrink-0", failed && "text-danger", copied && "text-success")} />
      <span className={cn(failed && "text-danger", copied && "text-success")}>{label}</span>
    </button>
  );
}

/** The card itself: a title, a short muted description, the site with an
 * outward arrow, and a control that copies the whole address. */
export function LinkPreviewCard({ href, github }: { href: string; github?: GithubRef | null }) {
  let url: URL | null = null;
  try {
    url = new URL(href);
  } catch {
    url = null;
  }
  const host = url ? hostOf(url) : href;
  const Icon = github ? GITHUB_REF_ICONS[github.kind] : null;
  const title = github
    ? github.kind === "commit"
      ? t("links.card.commit", { id: githubRefLabel(github, false) })
      : t(github.kind === "pull" ? "links.card.pullRequest" : github.kind === "issue" ? "links.card.issue" : "links.card.reference", { id: githubRefLabel(github, false) })
    : host;
  const description = github ? `${github.owner}/${github.repo}` : url ? pathOf(url) : "";
  return (
    <div className="w-[min(20rem,calc(100vw-1rem))] rounded-3xl bg-composer p-4 text-ink shadow-lg ring-1 ring-hairline/40">
      <div className="flex items-baseline gap-2">
        {Icon && <Icon size={15} aria-hidden="true" className="shrink-0 self-center text-ink-secondary" />}
        <div dir="auto" className="min-w-0 line-clamp-2 break-words text-[15px] font-semibold leading-snug">{title}</div>
      </div>
      {description && (
        <div dir="ltr" className="mt-1 line-clamp-3 break-all text-[13px] leading-5 text-ink-secondary [unicode-bidi:isolate]">
          {description}
        </div>
      )}
      <div className="mt-3 flex items-center gap-2 text-[13px] leading-5 text-ink-tertiary">
        {github ? <GitBranch size={14} aria-hidden="true" className="shrink-0" /> : <Globe size={14} aria-hidden="true" className="shrink-0" />}
        <span dir="ltr" className="min-w-0 flex-1 truncate [unicode-bidi:isolate]">{host}</span>
        <ArrowUpRight size={14} aria-hidden="true" className="shrink-0 rtl:-scale-x-100" />
      </div>
      <CopyLinkAction href={href} />
    </div>
  );
}

/** Wraps a link: hover (after a short delay), keyboard focus or a long press
 * opens the card, leaving closes it after a grace period that lets the
 * pointer move into the card. */
export function LinkHoverCard({ href, github, children }: { href: string; github?: GithubRef | null; children: (anchor: AnchorProps) => ReactNode }) {
  return <HoverCard card={() => <LinkPreviewCard href={href} github={github} />} kind="link-preview" label={href}>{children}</HoverCard>;
}

/** The pointer must rest this long on an anchor before `onIntent` runs (a
 * pointer crossing it on the way elsewhere asks for nothing). */
export const HOVER_INTENT_MS = 80;
/** A card that closed less than this long ago keeps the next one warm. */
export const HOVER_WARM_WINDOW_MS = 300;
/** ...which then opens after this long instead of HOVER_OPEN_DELAY_MS. */
export const HOVER_WARM_OPEN_MS = 80;
/** The exit of a card that animates (`motion`). */
export const HOVER_EXIT_MS = MOTION_MS.instant;

/** What a card's render function is told while it is open. */
export interface HoverCardState {
  /** pinned open by a click, Enter or Space on the anchor */
  pinned: boolean;
  /** close (and unpin) the card */
  close: () => void;
  /** pin the card open (a click inside it that goes somewhere) */
  pin: () => void;
}

// `pending`: this card asked for the place of the pinned card and waits for that card's
// guard to answer; nothing of it is on screen, takes focus or holds a place while it waits.
type Mode = "closed" | "hover" | "pending" | "pinned";

// When the last card that asked for the warm switch closed, and the one card
// that is pinned (only one at a time), as the hand that gives its place away: the
// card that wants that place calls it instead of taking it. The pinned card's
// guard, if it has one, answers with `taken` when the person does, so a card
// holding work the person has not finished is never covered by the card that came
// to replace it, and the card on its way in learns both answers: taken, it mounts,
// refused, it never opened at all.
let warmClosedAt = Number.NEGATIVE_INFINITY;
let pinnedHolder: ((answered: (taken: boolean) => void) => void) | null = null;

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function cardHolds(next: EventTarget | null, card: HTMLElement | null, anchor: HTMLElement | null): boolean {
  return next instanceof Node && (card?.contains(next) === true || next === anchor || anchor?.contains(next) === true);
}

/** The first control a person can Tab to. A button kept out of the tab order
 * (`tabIndex` -1, as on an unpinned record card) is not one. */
function firstTabStop(card: HTMLElement | null): HTMLElement | null {
  if (!card) return null;
  return [...card.querySelectorAll<HTMLElement>(FOCUSABLE)].find((item) => item.tabIndex >= 0) ?? null;
}

/** A control Tab can land on. The focusable selector also matches the
 * composer's file input (display: none) and anything inert. Focusing one
 * of those does nothing, so a Tab already cancelled stays where it was. */
function isActuallyTabbable(element: HTMLElement): boolean {
  if (element.tabIndex < 0 || element.closest("[inert], [hidden]")) return false;
  if (element instanceof HTMLInputElement && element.type === "hidden") return false;
  const view = element.ownerDocument.defaultView;
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = view?.getComputedStyle(node);
    if (!style) continue;
    if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return false;
  }
  return true;
}

/** Focus the next control after the link that can take focus. Returns whether
 * focus moved, so the caller can cancel native Tab only then. Nothing after
 * the link stays put: sending focus back to the link traps the next Tab on
 * Copy link. */
function focusAfterAnchor(anchor: HTMLElement | null, card: HTMLElement | null): boolean {
  if (!anchor) return false;
  const next = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)].find((item) =>
    isActuallyTabbable(item) && item !== anchor && card?.contains(item) !== true
    && (anchor.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
  if (!next) return false;
  next.focus();
  return document.activeElement === next;
}

/** Tab forward from the card's last action. A later control takes focus.
 * Nothing after the link ends the card's handling and leaves the key alone. */
function leaveCardForward(anchor: HTMLElement | null, card: HTMLElement | null, end: () => void): boolean {
  const moved = focusAfterAnchor(anchor, card);
  if (!moved) end();
  return moved;
}

function dismissOpenCard(options: {
  clear: () => void;
  holds: boolean;
  mark: () => void;
  close: () => void;
  guard: ((go: (taken?: boolean) => void) => void) | undefined;
  returnFocus: () => void;
}) {
  options.clear();
  const proceed = (taken?: boolean) => {
    if (taken === false) return;
    options.mark();
    options.close();
    if (options.holds) options.returnFocus();
  };
  if (options.guard) options.guard(proceed);
  else proceed();
}

function hoverCardKeyDown(
  event: React.KeyboardEvent<HTMLDivElement>,
  card: HTMLElement | null,
  pinned: boolean,
  onEscape: () => void,
  onShiftTabOut: () => void,
  onTabOut: () => boolean,
) {
  if (event.key === "Escape") {
    if (pinned) return;
    event.preventDefault();
    event.stopPropagation();
    onEscape();
    return;
  }
  if (event.key !== "Tab" || !card) return;
  const items = [...card.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => item.tabIndex >= 0);
  if (!items.length) {
    if (pinned) event.preventDefault();
    return;
  }
  const first = items[0]!;
  const last = items[items.length - 1]!;
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !card.contains(active))) {
    event.preventDefault();
    if (pinned) last.focus();
    else onShiftTabOut();
    return;
  }
  if (!event.shiftKey && (active === last || !card.contains(active))) {
    if (pinned) {
      event.preventDefault();
      first.focus();
      return;
    }
    // Cancel native Tab only once a real control after the link will take focus.
    // A hidden or inert match (the composer file input) refuses focus, and
    // cancelling first would leave the key stuck on Copy link.
    const moved = onTabOut();
    if (moved) event.preventDefault();
  }
}

type HoverCardPlacement = (card: { width: number; height: number }, view: { width: number; height: number }) => { left: number; top: number; room?: number };
type HoverCardOffset = { dx: number; dy: number };

function usePinnedHoverCardFocus(pinned: boolean, cardRef: RefObject<HTMLDivElement | null>) {
  // pinning moves focus into the card's first action; a card still loading
  // has none yet, so focus waits for it to arrive (and falls back to the
  // card's first control only if nothing took focus within four seconds)
  useEffect(() => {
    if (!pinned) return;
    let observer: MutationObserver | undefined;
    let giveUp: ReturnType<typeof setTimeout> | undefined;
    const focusFirst = () => {
      const first = cardRef.current?.querySelector<HTMLElement>("[data-hover-card-first]");
      first?.focus({ preventScroll: true });
      return Boolean(first);
    };
    const frame = requestAnimationFrame(() => {
      const box = cardRef.current;
      if (!box || focusFirst()) return;
      observer = new MutationObserver(() => { if (focusFirst()) { observer?.disconnect(); if (giveUp) clearTimeout(giveUp); } });
      observer.observe(box, { childList: true, subtree: true });
      giveUp = setTimeout(() => {
        observer?.disconnect();
        if (!box.contains(document.activeElement)) box.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true });
      }, 4_000);
    });
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      if (giveUp) clearTimeout(giveUp);
    };
  }, [pinned, cardRef]);
}

function useHoverCardPlacement({ open, pinned, requestClose, place, anchorRef, cardRef, lock, pinSource }: {
  open: boolean;
  pinned: boolean;
  requestClose: () => void;
  place?: HoverCardPlacement;
  anchorRef: RefObject<HTMLElement | null>;
  cardRef: RefObject<HTMLDivElement | null>;
  lock: RefObject<HoverCardOffset | null>;
  pinSource: RefObject<DOMRect | null>;
}) {
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const anchor = anchorRef.current, box = cardRef.current;
      if (!anchor || !box) return;
      if (place) {
        const spot = place({ width: box.offsetWidth, height: box.offsetHeight }, { width: window.innerWidth, height: window.innerHeight });
        box.style.left = `${spot.left}px`;
        box.style.top = `${spot.top}px`;
        if (spot.room !== undefined) box.style.setProperty("--hover-card-room", `${spot.room}px`);
        box.style.visibility = "visible";
        return;
      }
      const rects = anchor.getClientRects();
      const rect = rects.length ? rects[0]! : anchor.getBoundingClientRect();
      const held = lock.current;
      if (held) {
        // the top-left stays where it was; a taller card grows downward and scrolls inside
        const left = Math.min(Math.max(EDGE, window.innerWidth - box.offsetWidth - EDGE), Math.max(EDGE, rect.left + held.dx));
        const top = Math.max(EDGE, rect.top + held.dy);
        box.style.left = `${left}px`;
        box.style.top = `${top}px`;
        box.style.setProperty("--hover-card-room", `${Math.max(120, window.innerHeight - top - EDGE)}px`);
        box.style.visibility = "visible";
        return;
      }
      const spot = placeCard(rect, { width: box.offsetWidth, height: box.offsetHeight }, { width: window.innerWidth, height: window.innerHeight });
      box.style.left = `${spot.left}px`;
      box.style.top = `${spot.top}px`;
      box.dataset.side = spot.side;
      box.style.visibility = "visible";
    };
    update();
    const frame = pinned ? cardRef.current?.querySelector<HTMLElement>("[data-record-window]") : null;
    const source = pinSource.current;
    if (frame && source && frame.offsetWidth && frame.offsetHeight) {
      const host = cardRef.current!;
      frame.style.setProperty("--pin-x", `${source.left - host.offsetLeft - frame.offsetLeft}px`);
      frame.style.setProperty("--pin-y", `${source.top - host.offsetTop - frame.offsetTop}px`);
      frame.style.setProperty("--pin-scale-x", String(source.width / frame.offsetWidth));
      frame.style.setProperty("--pin-scale-y", String(source.height / frame.offsetHeight));
      frame.dataset.pinOrigin = "";
    }
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (anchorRef.current?.contains(target) || cardRef.current?.contains(target)) return;
      // A picker opened by the card is portalled to the document body.
      const pickers = cardRef.current?.querySelectorAll('[aria-expanded="true"][aria-controls]');
      for (const picker of pickers ?? []) {
        const menu = document.getElementById(picker.getAttribute("aria-controls")!);
        if (menu?.contains(target)) return;
      }
      requestClose();
    };
    // a card that loads grows or shrinks: it keeps its place against the anchor
    const observer = typeof ResizeObserver === "undefined" || !cardRef.current ? null : new ResizeObserver(update);
    if (observer && cardRef.current) observer.observe(cardRef.current);
    window.addEventListener("resize", update);
    // a scrolled transcript moves the link away from the card: an unpinned
    // card goes, a pinned one follows its anchor
    // (a card placed in the window does not follow its anchor: a scroll, its own included, moves nothing)
    const onScroll = pinned ? (place ? () => {} : update) : requestClose;
    window.addEventListener("scroll", onScroll, true);
    document.addEventListener("pointerdown", outside, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("pointerdown", outside, true);
    };
  }, [open, pinned, requestClose, place, anchorRef, cardRef, lock, pinSource]);
}

type CloseGuard = (close: (taken?: boolean) => void) => void;

function useCardCloseGuard(guardClose: CloseGuard | undefined, closeNow: () => void) {
  // the guard read as it is now, so the document listeners never re-attach for it
  const guard = useRef(guardClose);
  guard.current = guardClose;
  /** what a guard is handed back: taking the close means the card goes; `false` means the
   * answer was to stay, and nothing here changes */
  const go = useCallback((taken?: boolean) => {
    if (taken !== false) closeNow();
  }, [closeNow]);
  /** the card goes, unless its content holds the close: it then asks its own
   * question and takes `closeNow` when the person answers, or not at all */
  const requestClose = useCallback(() => {
    const ask = guard.current;
    if (ask) ask(go);
    else closeNow();
  }, [closeNow, go]);

  return { guard, requestClose };
}

function usePinnedCardHandOff(active: boolean, guard: RefObject<CloseGuard | undefined>, closeNow: () => void) {
  // The card waiting on this one's answer.
  const handOffWait = useRef<((taken: boolean) => void) | null>(null);
  /** this card's place in the one-card-at-a-time registry, for as long as it is pinned:
   * the card that wants that place calls it instead of taking it, and hears the answer
   * when the person gives it. No guard: the place is handed over at once, as before. */
  const handOff = useCallback((answered: (taken: boolean) => void) => {
    const yieldPin = () => {
      if (pinnedHolder === handOff) pinnedHolder = null;
      closeNow();
    };
    const ask = guard.current;
    if (!ask) {
      yieldPin();
      answered(true);
      return;
    }
    handOffWait.current = answered;
    ask((taken = true) => {
      if (handOffWait.current === answered) handOffWait.current = null;
      if (!taken) {
        answered(false);
        return;
      }
      yieldPin();
      answered(true);
    });
  }, [closeNow]);
  /** this card went without answering the card waiting on it (its own close took it, its
   * content closed it): the place is free, so that card takes it */
  const releaseHandOff = () => {
    const waiting = handOffWait.current;
    handOffWait.current = null;
    waiting?.(true);
  };

  // one pinned card at a time: the place changes hands in takePin, which asks the card
  // holding it first, and the registry only ever names the card that is really pinned
  useEffect(() => {
    if (!active) return;
    pinnedHolder = handOff;
    return () => {
      if (pinnedHolder !== handOff) return;
      pinnedHolder = null;
      releaseHandOff();
    };
  }, [active, handOff]);

  return handOff;
}

/** The same mechanics around any card: `card` is called only while open
 * (so it may load what it shows lazily), `kind` names the floating box
 * (`data-<kind>`). Used by links, by the bot library's files and by record
 * cards. Every prop after `children` is optional and off by default, so the
 * first two users behave as before:
 *
 * - `onIntent`: runs once the pointer has rested on the anchor for 80 ms (a
 *   prefetch);
 * - `pinnable`: a click, Enter or Space on the anchor pins the card open. A
 *   pinned card is a non-modal dialog (named by `label`), keeps its place
 *   while the transcript scrolls, holds Tab inside, and closes on Escape
 *   (focus goes back to the anchor), a click outside or its own close. One
 *   card is pinned at a time, and the card that takes another's place asks it
 *   first: while that card holds its close, the new one waits unseen (nothing
 *   of it mounts, takes focus or covers the question), and it never opens at
 *   all when the answer is that the other card stays. After Escape the card
 *   stays closed until the pointer has left the anchor;
 * - `warm`: a card that closed less than 300 ms ago makes the next one open
 *   after 80 ms;
 * - `motion`: a preview rises in over 120 ms (a 50 ms fade when warm) and
 *   fades out over 50 ms. A record window grows from its card or chip in
 *   200 ms and returns in 120 ms. Reduced motion uses a 120 ms fade;
 * - `place`: the card is too large to sit against its anchor (a record card,
 *   #5053). It sits where `place` says in the window, whatever the anchor and
 *   the scroll, and `room` is the height it may take there
 *   (`--hover-card-room`);
 * - `guardClose`: what would close the card asks first. Whatever would close
 *   it (a click outside, its own close, another card taking its place, the
 *   anchor again) hands the close to `guardClose`, which takes it when it
 *   pleases, later, or never: a card holding work the person has not
 *   finished, like a record window with a note half written. It answers that
 *   the card stays with `close(false)`, and the card then does not go.
 * - `openPinned`: the card pins as it mounts, as a click on its anchor would
 *   (a record put back from its own window, M-20261210-006), and `onClosed`
 *   hears when a card that was open went away.
 */
export function HoverCard({ card, kind, children, onIntent, pinnable = false, label, warm = false, motion = false, disabled = false, trigger = "hover", place, guardClose, openPinned = false, onClosed, morphId }: {
  card: (state: HoverCardState) => ReactNode;
  kind: string;
  children: (anchor: AnchorProps) => ReactNode;
  onIntent?: () => void;
  pinnable?: boolean;
  label?: string;
  warm?: boolean;
  motion?: boolean;
  /** the anchor asks for no card (a card already open stays until it closes) */
  disabled?: boolean;
  /** "click": the card opens only on a click, Enter or Space (pinned), never on
   * hover, focus or long press; the pointer resting still runs `onIntent` */
  trigger?: "hover" | "click";
  place?: HoverCardPlacement;
  /** asked before the card closes, with the close to take: it calls `close` now, later, or
   * never, and `close(false)` answers that the card stays (a card waiting to take its place
   * reads that answer) */
  guardClose?: CloseGuard;
  /** pin the card as it mounts, as a click on the anchor would */
  openPinned?: boolean;
  /** a card that was open went away */
  onClosed?: () => void;
  /** A record chip: its pinned window morphs from the chip. Hover does not. */
  morphId?: string;
}) {
  const byClick = trigger === "click";
  const [mode, setMode] = useState<Mode>("closed");
  // a copy control inside the card has focus: the card is a dialog then, so
  // Tab can stay there without the link's blur closing it
  const [actionFocused, setActionFocused] = useState(false);
  const [inert, setInert] = useState(false);
  const modeNow = useRef(mode);
  modeNow.current = mode;
  // a card waiting on another card's answer is not open: none of this card is on screen
  const open = mode === "hover" || mode === "pinned";
  const pinned = mode === "pinned";
  const id = useId();
  const anchorRef = useRef<HTMLElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const intent = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pressed = useRef(false);
  const pressStart = useRef<{ x: number; y: number } | null>(null);
  const dismissed = useRef(false);
  // whether the pointer is on the anchor or on the card right now: Escape keeps
  // a card closed only while that holds, so a later visit is never ignored
  const pointerOver = useRef(false);
  const openedWarm = useRef(false);
  // focus handed back to the anchor after Escape must not reopen the card
  const returning = useRef(false);
  // Tab left the last action and nothing follows the link. The next Tab is the browser's.
  const released = useRef(false);
  const wasOpen = useRef(false);
  // A pinned record window keeps its window timings through the close: `pinned`
  // flips off before the exit plays, and the exit would otherwise fall back
  // to the hover card's 50 ms.
  const wasPinned = useRef(false);
  const pinSource = useRef<DOMRect | null>(null);
  // where the card sits against its anchor once the person navigates inside it:
  // kept until it closes, so a card that changes height never flips or jumps
  const lock = useRef<HoverCardOffset | null>(null);
  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = undefined;
  };
  const clearIntent = () => {
    if (intent.current) clearTimeout(intent.current);
    intent.current = undefined;
  };
  const later = useCallback((value: boolean, ms: number) => {
    clear();
    timer.current = setTimeout(() => setMode((current) => value ? (current === "closed" ? "hover" : current) : current === "pinned" || current === "pending" ? current : "closed"), ms);
  }, []);
  const closeNow = useCallback(() => {
    clear();
    if (morphId && modeNow.current === "pinned") setInert(true);
    morphRecordSwitch(morphId, modeNow.current, "closed", anchorRef.current, () => cardRef.current, () => setMode("closed"));
  }, [morphId]);
  const { guard, requestClose } = useCardCloseGuard(guardClose, closeNow);
  const handOff = usePinnedCardHandOff(pinned && !inert, guard, closeNow);
  // The mode to restore if the pin is refused, and the attempt that asked for it.
  const pendingFrom = useRef<Mode>("closed");
  const pinTry = useRef(0);

  /** this card pins. The pinned card it takes the place of is asked first, like any other
   * close. A card with nothing to hold gives way on the spot; a card that stops to ask
   * leaves this one unseen until that close really runs, and this pin never happened at all
   * when the answer is to keep the other card, so the question is never covered. */
  const takePin = () => {
    if (motion && modeNow.current !== "pinned") {
      const preview = modeNow.current === "hover" ? cardRef.current?.querySelector("[data-record-card-body]") : null;
      const source = preview ?? anchorRef.current;
      pinSource.current = source?.getBoundingClientRect() ?? null;
    }
    const other = pinnedHolder;
    if (!other || other === handOff) {
      morphRecordSwitch(morphId, modeNow.current, "pinned", anchorRef.current, () => cardRef.current, () => setMode("pinned"));
      return;
    }
    pendingFrom.current = modeNow.current;
    const hand = ++pinTry.current;
    let answered = false;
    other((taken) => {
      answered = true;
      // an answer to a pin this card gave up on, or asked for again, changes nothing here
      if (hand !== pinTry.current) return;
      const next = taken ? "pinned" : pendingFrom.current;
      morphRecordSwitch(morphId, modeNow.current, next, anchorRef.current, () => cardRef.current, () => setMode(next));
    });
    if (!answered) setMode("pending");
  };
  /** the person gave up on a pin still waiting: back where the click found them, and the
   * answer that card eventually gives (it still holds the place) is not theirs anymore */
  const dropPin = () => {
    pinTry.current++;
    setMode(pendingFrom.current);
  };
  useEffect(() => () => { clear(); clearIntent(); }, []);

  // The pinned morph owns its exit. A hover preview still plays its usual fade.
  const pinnedMorph = Boolean(morphId && pinned);
  if (open) wasPinned.current = pinned;
  const windowTiming = wasPinned.current;
  const anim = useMenuMotion(motion && open && !pinnedMorph, windowTiming ? MOTION_MS.micro : HOVER_EXIT_MS);
  const previewExit = anim.closing && !(morphId && windowTiming);
  const rendered = open || (motion && previewExit);
  const showAsWindow = pinned || (motion && previewExit && windowTiming);
  useLayoutEffect(() => { if (!open) setInert(false); }, [open]);

  const closedHook = useRef(onClosed);
  closedHook.current = onClosed;
  useEffect(() => {
    if (wasOpen.current && !open && warm) warmClosedAt = Date.now();
    if (wasOpen.current && !open) closedHook.current?.();
    wasOpen.current = open;
    if (!open) {
      lock.current = null;
      setActionFocused(false);
      if (document.activeElement !== anchorRef.current) released.current = false;
    }
  }, [open, warm]);

  // a card asked for open: it takes the pinned place as a click on its anchor does
  const openedOnMount = useRef(false);
  useEffect(() => {
    if (!openPinned || !pinnable || openedOnMount.current) return;
    // Returning from a separate window can start a synchronous fade.
    // Wait until React has finished the effects of this mount.
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      openedOnMount.current = true;
      takePin();
    });
    return () => { cancelled = true; };
  });

  usePinnedHoverCardFocus(pinned && !inert, cardRef);
  useHoverCardPlacement({ open: open && !inert, pinned, requestClose, place, anchorRef, cardRef, lock, pinSource });

  // Escape anywhere closes a pinnable card and keeps it closed while the
  // pointer still rests on the anchor
  useEffect(() => {
    if (!pinnable || !open || inert) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const holdsFocus = cardRef.current?.contains(document.activeElement) ?? false;
      const proceed = (taken?: boolean) => {
        if (taken === false) return;
        dismissed.current = pointerOver.current;
        clear();
        closeNow();
        if (holdsFocus || pinned) returnFocus();
      };
      const ask = guard.current;
      if (ask) ask(proceed);
      else proceed();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [pinnable, open, pinned, inert, closeNow]);

  /** focus goes back to the anchor without that focus opening the card again */
  const returnFocus = () => {
    returning.current = true;
    anchorRef.current?.focus({ preventScroll: true });
    returning.current = false;
  };

  const togglePin = () => {
    if (inert) return;
    clear();
    // the anchor's own click closes like any other: a card that holds its close is asked first
    const ask = guard.current;
    if (mode === "pinned" && ask) {
      ask((taken = true) => { if (taken) closeNow(); });
      return;
    }
    if (mode === "pinned") {
      closeNow();
      return;
    }
    // a pin still waiting on another card's question, pressed again: that pin is given up
    if (mode === "pending") dropPin();
    else takePin();
  };

  const anchor: AnchorProps = {
    ref: (node) => { anchorRef.current = node; },
    "aria-describedby": open && !pinned && !actionFocused ? id : undefined,
    ...(pinnable ? { "aria-haspopup": "dialog" as const, "aria-expanded": pinned } : {}),
    onPointerEnter: (event) => {
      if (event.pointerType === "touch") return;
      released.current = false;
      pointerOver.current = true;
      if (dismissed.current || disabled) return;
      clearIntent();
      if (onIntent) intent.current = setTimeout(onIntent, HOVER_INTENT_MS);
      if (byClick) return;
      const isWarm = warm && Date.now() - warmClosedAt < HOVER_WARM_WINDOW_MS;
      openedWarm.current = isWarm;
      later(true, isWarm ? HOVER_WARM_OPEN_MS : HOVER_OPEN_DELAY_MS);
    },
    onPointerLeave: (event) => {
      if (event.pointerType === "touch") return;
      pointerOver.current = false;
      dismissed.current = false;
      clearIntent();
      later(false, HOVER_CLOSE_GRACE_MS);
    },
    onFocus: (event) => {
      // a Tab that already left the last action must not open the card again
      if (released.current) return;
      // keyboard focus only: a click focuses the link too
      if (!byClick && !returning.current && !disabled && event.currentTarget.matches(":focus-visible")) {
        clear();
        openedWarm.current = false;
        onIntent?.();
        setMode((current) => current === "closed" ? "hover" : current);
      }
    },
    onBlur: (event) => {
      const stays = cardHolds(event.relatedTarget, cardRef.current, null);
      if (!stays) released.current = false;
      if (pinned || byClick || stays) return;
      later(false, 0);
    },
    onKeyDown: (event) => {
      if (inert) return;
      if (event.key === "Tab" && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey && open && !pinned && !released.current) {
        const action = firstTabStop(cardRef.current);
        if (action) {
          event.preventDefault();
          action.focus();
          return;
        }
      }
      if (event.key === "Escape" && open) {
        event.stopPropagation();
        clear();
        const proceed = (taken?: boolean) => {
          if (taken === false) return;
          dismissed.current = pinnable && pointerOver.current;
          closeNow();
        };
        const ask = guard.current;
        if (ask) ask(proceed);
        else proceed();
        return;
      }
      // Space presses a link like a button; Enter already clicks it (a real
      // button does both itself)
      if (pinnable && !disabled && event.currentTarget.tagName !== "BUTTON" && event.key === " " && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        togglePin();
      }
    },
    onPointerDown: (event) => {
      if (byClick || event.pointerType !== "touch") return;
      pressed.current = false;
      pressStart.current = { x: event.clientX, y: event.clientY };
      clear();
      timer.current = setTimeout(() => {
        pressed.current = true;
        setMode((current) => current === "closed" ? "hover" : current);
      }, LONG_PRESS_MS);
    },
    onPointerMove: (event) => {
      const start = pressStart.current;
      if (event.pointerType !== "touch" || !start || pressed.current) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > LONG_PRESS_SLOP_PX) {
        pressStart.current = null;
        clear();
      }
    },
    onPointerUp: (event) => {
      if (event.pointerType !== "touch") return;
      pressStart.current = null;
      if (!pressed.current) clear();
    },
    onClick: (event) => {
      // the long press showed the card; lifting the finger must not also
      // open the link
      if (pressed.current) {
        event.preventDefault();
        pressed.current = false;
        return;
      }
      // a click pins; Cmd or Ctrl + click is the owner's own (open it)
      if (pinnable && !disabled && !event.defaultPrevented && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        togglePin();
      }
    },
    onContextMenu: (event) => {
      if (pressed.current || open) event.preventDefault();
    },
  };

  const motionClass = !motion || pinnedMorph ? "" : anim.closing ? "hover-card-out" : !pinned && openedWarm.current ? "hover-card-warm" : "hover-card-in";

  return (
    <>
      {children(anchor)}
      {rendered && createPortal(
        <div
          ref={cardRef}
          id={id}
          role={showAsWindow || actionFocused ? "dialog" : "tooltip"}
          aria-label={showAsWindow || actionFocused ? label : undefined}
          inert={inert || undefined}
          aria-hidden={inert || undefined}
          {...{ [`data-${kind}`]: "" }}
          data-pinned={showAsWindow ? "" : undefined}
          className={cn("fixed z-50", motionClass)}
          style={{ left: 0, top: 0, visibility: "hidden" }}
          {...(motion && !pinnedMorph ? anim.exitProps : {})}
          onKeyDown={(event) => hoverCardKeyDown(event, cardRef.current, pinned, () => dismissOpenCard({
            clear, holds: cardRef.current?.contains(document.activeElement) ?? false,
            mark: () => { dismissed.current = pinnable && pointerOver.current; }, close: closeNow,
            guard: guard.current, returnFocus,
          }), () => anchorRef.current?.focus(), () => leaveCardForward(anchorRef.current, cardRef.current, () => { released.current = true; later(false, 0); }))}
          onFocus={(event) => { const target = event.target; if (target instanceof HTMLElement && target !== event.currentTarget && target.tabIndex >= 0) setActionFocused(true); }}
          onBlur={(event) => { if (pinned || byClick || cardHolds(event.relatedTarget, cardRef.current, anchorRef.current)) return; setActionFocused(false); later(false, 0); }}
          onPointerEnter={(event) => { if (event.pointerType !== "touch") { pointerOver.current = true; clear(); } }}
          onPointerLeave={(event) => {
            if (event.pointerType === "touch") return;
            pointerOver.current = false;
            dismissed.current = false;
            if (cardRef.current?.contains(document.activeElement)) return;
            later(false, HOVER_CLOSE_GRACE_MS);
          }}
        >
          {card({
            pinned,
            // closing a pinned card by hand puts focus back on its anchor
            close: () => {
              const held = pinned || (cardRef.current?.contains(document.activeElement) ?? false);
              const close = (taken?: boolean) => {
                if (taken === false) return;
                closeNow();
                if (held) returnFocus();
              };
              const ask = guard.current;
              if (ask) ask(close);
              else close();
            },
            pin: () => {
              clear();
              takePin();
              const a = anchorRef.current, box = cardRef.current;
              if (a && box && !lock.current) {
                const rects = a.getClientRects();
                const rect = rects.length ? rects[0]! : a.getBoundingClientRect();
                const at = box.getBoundingClientRect();
                lock.current = { dx: at.left - rect.left, dy: at.top - rect.top };
              }
            },
          })}
        </div>,
        document.body,
      )}
    </>
  );
}

export type AnchorProps = {
  ref: (node: HTMLElement | null) => void;
  "aria-describedby"?: string;
  "aria-haspopup"?: "dialog";
  "aria-expanded"?: boolean;
  onPointerEnter: (event: React.PointerEvent<HTMLElement>) => void;
  onPointerLeave: (event: React.PointerEvent<HTMLElement>) => void;
  onPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
  onPointerMove: (event: React.PointerEvent<HTMLElement>) => void;
  onPointerUp: (event: React.PointerEvent<HTMLElement>) => void;
  onFocus: (event: React.FocusEvent<HTMLElement>) => void;
  onBlur: (event: React.FocusEvent<HTMLElement>) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
  onClick: (event: React.MouseEvent<HTMLElement>) => void;
  onContextMenu: (event: React.MouseEvent<HTMLElement>) => void;
};
