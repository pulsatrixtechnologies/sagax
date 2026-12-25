// One ring of the message bar with its one-line tip and its panel, both drawn
// over the message box, never on it (#10385, M-20261223-082).
import { ChevronDown } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";

import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { cn } from "@/lib/cn";
import type { MeasureTone } from "@/lib/usage-pill";
import { EASE, MOTION_MS, prefersReducedMotion } from "@/lib/motion";
import { AnchoredPopover, PLACE_POPOVER, useAnchoredDismissRoot } from "../AnchoredPopover";
import { useMenuMotion } from "../MenuMotion";
import { DARK_TIP } from "../TipBubble";

export const TIP = cn("meter-tip pointer-events-none text-[12px] leading-4 shadow-md", DARK_TIP);

export type MeterHalf = "context" | "usage";

/** Changes the panel's height on transforms alone: the new layout is measured
 * at once, then the surface, its foot on the message box, stretches to it and
 * what sits above ([data-flip]) travels from its old place. */
type Grow = (update: () => void) => void;
const GrowContext = createContext<Grow>((update) => update());

function useGrow(pop: RefObject<HTMLElement | null>): Grow {
  return useCallback((update) => {
    const panel = pop.current;
    const surface = panel?.querySelector<HTMLElement>("[data-meter-surface]");
    const scroller = panel?.querySelector<HTMLElement>("[data-meter-scroll]");
    if (!panel || !surface || !scroller || prefersReducedMotion() || typeof surface.animate !== "function") {
      flushSync(update);
      panel?.dispatchEvent(new Event(PLACE_POPOVER));
      return;
    }
    const blocks = [...panel.querySelectorAll<HTMLElement>("[data-flip]")];
    const before = blocks.map((node) => node.getBoundingClientRect().top);
    const height = surface.getBoundingClientRect().height;
    flushSync(update);
    panel.dispatchEvent(new Event(PLACE_POPOVER)); // placed before this frame is painted
    const timing = { duration: MOTION_MS.ui, easing: EASE.outQuint };
    const next = surface.getBoundingClientRect().height;
    if (!next || next === height) return;
    if (scroller.scrollHeight <= scroller.clientHeight) scroller.style.overflow = "visible";
    const moved = surface.animate([{ transform: `scaleY(${height / next})` }, { transform: "none" }], timing);
    blocks.forEach((node, index) => {
      if (!node.isConnected) return;
      const travel = before[index]! - node.getBoundingClientRect().top;
      if (travel) node.animate([{ transform: `translateY(${travel}px)` }, { transform: "none" }], timing);
    });
    moved.onfinish = moved.oncancel = () => { scroller.style.overflow = ""; };
  }, [pop]);
}

/** A part of a panel opened and closed in place. */
export function useDisclosure() {
  const grow = useContext(GrowContext);
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const toggle = () => {
    if (!open) { grow(() => setOpen(true)); return; }
    if (leaving) return;
    setLeaving(true);
    timer.current = setTimeout(() => grow(() => { setOpen(false); setLeaving(false); }), prefersReducedMotion() ? 0 : MOTION_MS.instant);
  };
  return { open, shown: open && !leaving, leaving, toggle };
}

const FOCUSABLE = 'button:not(:disabled), a[href], [tabindex="0"]';

/** Tab goes round inside the panel. */
function trapTab(event: KeyboardEvent<HTMLElement>, panel: HTMLElement | null) {
  if (event.key !== "Tab" || !panel) return;
  const stops = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((node) => !node.closest("[inert]"));
  if (!stops.length) { event.preventDefault(); return; }
  const here = stops.indexOf(document.activeElement as HTMLElement);
  // from the panel itself, from a list it opened, or past an end: stay inside
  if (here < 0 || (event.shiftKey ? here === 0 : here === stops.length - 1)) {
    event.preventDefault();
    (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
  }
}

/** The button's own sides and the message box's top: what opens over the
 * button never covers the box, whether the button is in it, under or above. */
function useOverBox(root: RefObject<HTMLElement | null>): RefObject<HTMLElement | null> {
  return useMemo(() => {
    const anchor = {
      getBoundingClientRect() {
        const own = root.current!.getBoundingClientRect();
        const box = root.current!.closest("[data-composer-shell]")?.querySelector("[data-composer-box]")?.getBoundingClientRect();
        const top = box ? Math.min(own.top, box.top) : own.top;
        return new DOMRect(own.left, top, own.width, own.bottom - top);
      },
    };
    return { get current() { return root.current ? anchor as unknown as HTMLElement : null; } } as RefObject<HTMLElement | null>;
  }, [root]);
}

/** A list the panel itself opened (the auto-compact select) is inside it. */
const nestedList = () => document.querySelector('[data-anchored-popover][role="listbox"]');

export function MeterButton({ name, tone, label, tip, panel, panelLabel, width, className, align = "end", open, onOpen, children }: {
  name: MeterHalf;
  tone: MeasureTone;
  label: string;
  tip: string;
  panel: () => ReactNode;
  panelLabel: string;
  width: number;
  className: string;
  align?: "start" | "end";
  open: boolean;
  onOpen: (open: boolean) => void;
  children: ReactNode;
}) {
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const anchor = useOverBox(root);
  const [hover, setHover] = useState(false);
  const [more, setMore] = useState(false);
  const returning = useRef(false);
  const motion = useMenuMotion(open, MOTION_MS.micro);
  const grow = useGrow(pop);
  const own = useAnchoredDismissRoot(root, pop);
  const dismissRoot = useRef({ contains: (target: unknown) => Boolean(own.current?.contains(target)) || (target instanceof Node && Boolean(nestedList()?.contains(target))) });
  const close = () => {
    if (pop.current?.contains(document.activeElement)) {
      returning.current = true;
      button.current?.focus({ preventScroll: true });
      returning.current = false;
    }
    onOpen(false);
  };
  usePopoverDismiss(open, dismissRoot, close);
  // the panel itself first: a space typed after opening must not press a control
  useLayoutEffect(() => { if (open) pop.current?.focus({ preventScroll: true }); }, [open]);
  useEffect(() => {
    const node = scroller.current;
    if (!motion.shown || !node) return;
    const read = () => setMore(node.scrollTop + node.clientHeight < node.scrollHeight - 2);
    read();
    node.addEventListener("scroll", read, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(node);
    if (node.firstElementChild) observer?.observe(node.firstElementChild);
    return () => { node.removeEventListener("scroll", read); observer?.disconnect(); };
  }, [motion.shown]);
  return (
    <span ref={root} data-composer-meter={name} className="relative flex shrink-0 items-center"
      onPointerEnter={(event) => setHover(event.pointerType !== "touch")} onPointerLeave={() => setHover(false)}>
      <button ref={button} type="button" data-composer-meter-half={name} data-tone={tone} aria-haspopup="dialog" aria-expanded={open} aria-label={label}
        onClick={() => onOpen(!open)} onBlur={() => setHover(false)}
        onFocus={(event) => { if (!returning.current && event.target.matches(":focus-visible")) setHover(true); }}
        className={cn("meter-hit outline-none focus-visible:ring-2 focus-visible:ring-focus", className)}>
        {children}
      </button>
      {hover && !motion.shown && (
        <AnchoredPopover anchorRef={anchor} side="top" align={align} gap={6} role="tooltip" className={cn(TIP, "whitespace-pre")}>{tip}</AnchoredPopover>
      )}
      {motion.shown && (
        <AnchoredPopover anchorRef={anchor} popoverRef={pop} side="top" align={align} gap={6} role="dialog" tabIndex={-1} aria-label={panelLabel}
          onKeyDown={(event) => trapTab(event, pop.current)}
          data-composer-meter-detail={name} data-closing={motion.closing ? "" : undefined} {...motion.exitProps}
          style={{ width: `min(${width}px, calc(100vw - 16px))`, "--meter-origin": align === "end" ? "calc(100% - 14px)" : "14px" } as CSSProperties}
          className="meter-panel popover-surface flex flex-col outline-none!">
          <span data-meter-surface="" aria-hidden="true" className="menu-surface pointer-events-none absolute inset-0 origin-bottom rounded-[20px]" />
          <div ref={scroller} data-meter-scroll="" data-more={more ? "" : undefined} className="menu-scroll relative min-h-0 overflow-y-auto overscroll-contain rounded-[20px]">
            <div><GrowContext.Provider value={grow}>{panel()}</GrowContext.Provider></div>
          </div>
          {more && (
            <span aria-hidden="true" className="meter-tip pointer-events-none absolute bottom-1.5 left-1/2 -ml-3 flex size-6 items-center justify-center rounded-full bg-[var(--menu-fill)] text-ink-secondary shadow-md ring-1 ring-ink/10">
              <ChevronDown size={14} />
            </span>
          )}
        </AnchoredPopover>
      )}
    </span>
  );
}
