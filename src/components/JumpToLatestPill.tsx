// "Jump to latest": one tap back to the end of a transcript read in
// scrollback. Drawn over the transcript above the composer, so it steps
// aside from any chip marked `data-jump-pill-avoid` (the stacked
// "N conversations with ..." chip) and from the controls of a card that
// waits for the person (#10155): beside them when there is room, hidden
// while it would cover one, or when a lifted card leaves it no room under
// the conversation header. Under the composer dock (z-[3]), so a menu, a
// sheet or a card the dock opens passes in front of it. Shared by bot
// chats and rooms.
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ArrowDown } from "lucide-react";
import { t } from "@/lib/i18n";
import { CTA_DEFAULT } from "@/lib/voice-cta";
import { cn } from "@/lib/cn";
import { placeJumpPill, type JumpPillPlace } from "@/lib/jump-pill-place";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { MOTION_MS } from "@/lib/motion";
import { useMenuMotion, type MenuMotion } from "./MenuMotion";
import { usePiecePosition } from "./ui-customize/UiCustomizeMode";

/** How far from the pane's side the button sits when Customize puts it there (left-4, right-4). */
const HOME_INSET = 16;

const PENDING_CARD = ':is([data-inline-approval], [data-ask-card="pending"], [data-proposal-card])';
const AVOID = `[data-jump-pill-avoid], ${PENDING_CARD} :is(button, input, select, textarea, a, label, summary)`;

/** How far from the pane's bottom the pill must rest to stay above what the
 * composer dock, drawn over it, paints above its own measured height: a
 * floating approval (lifted over the lines it would cut) and the backdrop
 * band over a pinned card. Null when neither is there. */
function clearOfDock(pane: Element): number | null {
  const approval = pane.querySelector("[data-approval-fallback]");
  const pinned = pane.querySelector("[data-pinned-waiting]")?.closest("[data-composer-waiting-overlay]");
  if (!approval && !pinned) return null;
  const floor = pane.getBoundingClientRect().bottom;
  return Math.max(
    0,
    approval ? floor - approval.getBoundingClientRect().top + 16 : 0,
    pinned ? floor - pinned.getBoundingClientRect().top + (parseFloat(getComputedStyle(pinned, "::before").height) || 0) : 0,
  );
}

/** The lowest the conversation header reaches over the pane, or the pane's
 * own top: above that line the pill can be neither seen nor clicked. */
function ceilingOf(pane: Element): number {
  let header: Element | null = null;
  for (let node: Element | null = pane; node && !header; node = node.parentElement) header = node.querySelector("[data-chat-header-bar]");
  return Math.max(pane.getBoundingClientRect().top, header?.getBoundingClientRect().bottom ?? 0);
}

type JumpToLatestProps = {
  room?: boolean;
  onClick: () => void;
  /** Distance from the pane's bottom (above the composer). */
  bottom: number;
  /** The transcript scroller whose chips the pill keeps clear of. */
  scrollRef: RefObject<HTMLElement | null>;
};

/** The pill rises a few pixels as it appears and sinks back as it leaves
 * (#11695), or fades in place where the layout says so (#11804). `shown` off keeps it drawn, inert, until it has left. */
export function JumpToLatestPill({ shown = true, ...props }: JumpToLatestProps & { shown?: boolean }) {
  const fades = useInterfaceLayout().jumpToLatest === "roundFade";
  const motion = useMenuMotion(shown, fades ? MOTION_MS.ui : MOTION_MS.micro);
  return motion.shown ? <Pill {...props} motion={motion} /> : null;
}

function Pill({ onClick, bottom, scrollRef, room = false, motion }: JumpToLatestProps & { motion: MenuMotion }) {
  const ref = useRef<HTMLButtonElement>(null);
  // Grok Bot (#9901), Claude: a neutral round button, where Customize put it
  const round = useInterfaceLayout().jumpToLatest !== undefined;
  const chosen = usePiecePosition("jumpLatest");
  const home = round ? chosen : "center";
  const [place, setPlace] = useState<JumpPillPlace>({ mode: "center" });
  const [floor, setFloor] = useState(0);

  useLayoutEffect(() => {
    let frame = 0;
    // Scroll changes the rectangles, not which controls the pill avoids.
    // Only reuse a scan while the observer covers the same transcript.
    const observed = scrollRef.current;
    let clear = false;
    let obstacleNodes: NodeListOf<HTMLElement> | undefined;
    const mutations = typeof MutationObserver === "function" && observed ? new MutationObserver((records) => {
      if (records.some((record) => record.type === "childList" ||
        (record.type === "attributes" && record.attributeName !== "style"))) {
        obstacleNodes = undefined;
      }
      schedule();
    }) : null;
    const measure = () => {
      frame = 0;
      const pill = ref.current;
      const scroller = scrollRef.current;
      if (!pill || !scroller) return;
      const pane = pill.offsetParent;
      const dock = pane ? clearOfDock(pane) : null;
      clear = false;
      const lift = Math.round(dock ?? 0);
      setFloor(lift);
      // a short pane: the dock reaches so high that the pill would leave the
      // view while staying focusable
      if (pane && lift > bottom && pane.getBoundingClientRect().bottom - lift - pill.offsetHeight < ceilingOf(pane)) {
        setPlace((current) => current.mode === "hidden" ? current : { mode: "hidden" });
        return;
      }
      const chips = mutations && scroller === observed
        ? obstacleNodes ??= scroller.querySelectorAll<HTMLElement>(AVOID)
        : scroller.querySelectorAll<HTMLElement>(AVOID);
      if (!chips.length) {
        // Scrolling alone cannot create a collision. The observer still
        // schedules a measure for inserted controls and dock changes.
        clear = !!mutations && scroller === observed && !!pane && dock === null;
        setPlace((current) => current.mode === "center" ? current : { mode: "center" });
        return;
      }
      if (!(pane instanceof HTMLElement)) return;
      const paneBox = pane.getBoundingClientRect();
      const box = pill.getBoundingClientRect();
      const width = pill.offsetWidth || box.width;
      const left = home === "start" ? paneBox.left + HOME_INSET
        : home === "end" ? paneBox.right - HOME_INSET - width
          : paneBox.left + paneBox.width / 2 - width / 2;
      const view = scroller.getBoundingClientRect();
      const obstacles = [...chips]
        .map((node) => node.getBoundingClientRect())
        .filter((rect) => rect.bottom > view.top && rect.top < view.bottom);
      const next = placeJumpPill({
        pane: { left: paneBox.left, right: paneBox.right },
        pill: { left, right: left + width, top: box.top, bottom: box.bottom },
        obstacles,
      });
      setPlace((current) =>
        current.mode === next.mode && (next.mode !== "beside" || (current.mode === "beside" && Math.round(current.left) === Math.round(next.left)))
          ? current
          : next,
      );
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };
    measure();
    const onScroll = () => {
      if (!clear || observed !== scrollRef.current) schedule();
    };
    observed?.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", schedule);
    // the first measure read the pill a few pixels under its place
    const pill = ref.current;
    pill?.addEventListener("transitionend", schedule);
    // the pane, not the transcript alone: the dock's floating cards are
    // beside it, and grow by an inline style
    if (mutations && observed) {
      const root = ref.current?.offsetParent ?? observed;
      const options = {
        childList: true, characterData: true, subtree: true, attributes: true,
        attributeFilter: ["style", "data-jump-pill-avoid", "data-inline-approval", "data-ask-card", "data-proposal-card",
          "data-approval-fallback", "data-pinned-waiting", "data-composer-waiting-overlay"],
      };
      mutations.observe(root, options);
      if (!root.contains(observed)) mutations.observe(observed, options);
    }
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      observed?.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", schedule);
      pill?.removeEventListener("transitionend", schedule);
      mutations?.disconnect();
    };
  }, [scrollRef, bottom, floor, home]);

  if (home === "hidden") return null;
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      aria-label={t("chat.jumpToLatestAria")}
      data-jump-pill={place.mode}
      inert={motion.closing || undefined}
      aria-hidden={motion.closing || place.mode === "hidden" || undefined}
      tabIndex={place.mode === "hidden" ? -1 : undefined}
      title={round ? t("chat.jumpToLatest") : undefined}
      className={cn(
        "jump-pill-motion", motion.closing && "pointer-events-none",
        "absolute z-[2] flex items-center rounded-full border",
        round
          ? "size-8 touch:size-11 justify-center border-hairline bg-raised text-ink shadow-md hover:bg-raised-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          : cn("gap-1.5 border-hairline/40 px-3 py-1.5 text-[12.5px] shadow-lg", room ? `${CTA_DEFAULT} active:brightness-95` : "jump-pill-bot"),
        place.mode === "beside" ? "" : home === "start" ? "left-4" : home === "end" ? "right-4" : "left-1/2 -translate-x-1/2",
        place.mode === "hidden" && "invisible",
      )}
      style={{ bottom: Math.max(bottom, floor), ...(place.mode === "beside" ? { left: place.left } : {}) }}
    >
      {round ? <ArrowDown size={16} aria-hidden="true" /> : <><ArrowDown size={13} /> {t("chat.jumpToLatest")}</>}
    </button>
  );
}
