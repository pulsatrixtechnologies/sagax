// What waits on the person, on the floating mascot itself (#11704): a request
// that arrives is said in words over its head, then folds into a count on its
// shoulder; the prompt field carries the same as a bell. Both open the
// activity card (MascotControls.tsx, MascotTray).
import { useEffect, useRef, useState } from "react";
import { Bell } from "lucide-react";
import { useMenuMotion } from "@/components/MenuMotion";
import { t } from "@/lib/i18n";
import { MOTION_MS } from "@/lib/motion";
import { HOVER_GROWTH } from "./hover-controls";
import type { FloatingEvent, FloatingWaiting } from "./protocol";
import { OWL_BOX, OWL_SIZE } from "./stage-size";

/** How long a request that arrives stays in words before it folds into the count. */
export const ANNOUNCE_MS = 4500;

const waitingLabel = (count: number) => t(count === 1 ? "floatingBots.waiting.one" : "floatingBots.waiting.many", { count });

/** An arrival in words for ANNOUNCE_MS: a count that grew, or a newer request in the place of one just answered. */
function useAnnounced(count: number, at: number): boolean {
  // one more at each arrival, 0 once it folded: an answer given meanwhile leaves the time it has left alone
  const [arrival, setArrival] = useState(0);
  const before = useRef({ count, at });
  useEffect(() => {
    const arrived = count > before.current.count || (count > 0 && at > before.current.at);
    before.current = { count, at: Math.max(at, before.current.at) };
    if (arrived) setArrival((n) => n + 1);
  }, [count, at]);
  useEffect(() => {
    if (!arrival) return;
    const timer = setTimeout(() => setArrival(0), ANNOUNCE_MS);
    return () => clearTimeout(timer);
  }, [arrival]);
  return arrival > 0;
}

export interface MascotBadgeProps {
  waiting: FloatingWaiting | null;
  /** The activity card is open: it stands over the count. */
  open: boolean;
  /** There is room over the head for the words. */
  spell: boolean;
  /** How far the words slide sideways to stay on the screen, px (placement.ts wordsShift). */
  shift?: number;
  onEvent: (event: FloatingEvent) => void;
  hover: (on: boolean, touch?: boolean) => void;
}

/** The count on the mascot's shoulder. It grows with the mascot, and is not drawn when nothing waits. */
export function MascotBadge({ waiting, open, spell, shift = 0, onEvent, hover }: MascotBadgeProps) {
  const count = waiting?.hidden ? 0 : waiting?.count ?? 0;
  const motion = useMenuMotion(count > 0, MOTION_MS.micro);
  const kept = useRef({ count, latest: "" });
  if (count > 0) kept.current = { count, latest: waiting!.latest };
  const announced = useAnnounced(count, waiting?.at ?? 0);
  // the pointer's stay ends when the count goes or the card covers it: no pointer event says so then
  const over = useRef(false);
  const hoverRef = useRef(hover);
  hoverRef.current = hover;
  const gone = count === 0 || open;
  const leave = () => {
    if (!over.current) return;
    over.current = false;
    hoverRef.current(false);
  };
  useEffect(() => {
    if (gone) leave();
  }, [gone]);
  useEffect(() => leave, []);
  if (!motion.shown) return null;
  const { count: value, latest } = kept.current;
  const label = waitingLabel(value);
  return (
    <span className="fb-badge-holder" style={{ left: OWL_BOX.left, top: OWL_BOX.top, width: OWL_SIZE, height: OWL_SIZE, "--fb-grow": HOVER_GROWTH, "--fb-words-x": `${shift}px` } as React.CSSProperties}>
      <button
        type="button"
        className="fb-badge"
        data-mascot-badge=""
        data-tray-toggle=""
        data-leaving={motion.closing ? "" : undefined}
        data-open={open ? "" : undefined}
        data-spelled={announced && spell && !open && latest ? "" : undefined}
        aria-label={label}
        title={label}
        aria-expanded={open}
        tabIndex={gone ? -1 : undefined}
        onPointerEnter={(event) => {
          over.current = true;
          hover(true, event.pointerType === "touch");
        }}
        onPointerLeave={leave}
        onClick={() => onEvent({ type: "tray", open: !open })}
      >
        <span className="fb-badge-words" aria-hidden="true">{latest}</span>
        {/* a new count is a new element: it plays its arrival again */}
        <span key={value} className="fb-badge-count">{value}</span>
      </button>
    </span>
  );
}

/** The bell at the end of the prompt field: the count when something waits and the mascot does not already say it. */
export function ActivityBell({ count, open, onEvent }: { count: number; open: boolean; onEvent: (event: FloatingEvent) => void }) {
  const label = count > 0 ? waitingLabel(count) : t("floatingBots.controls.activity");
  return (
    <button type="button" className={count > 0 ? "fb-bell-count" : "fb-reply-btn"} data-pill-bell="" data-tray-toggle="" aria-label={label} title={label} aria-expanded={open} onClick={() => onEvent({ type: "tray", open: !open })}>
      {count > 0 ? <span key={count} className="fb-badge-count">{count}</span> : <Bell size={13} aria-hidden="true" />}
    </button>
  );
}
