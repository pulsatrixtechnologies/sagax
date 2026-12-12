// A figure whose digits roll to the new value. The duration and the curve
// are the motion tokens `--transition-duration-enter` and `--ease-out-quint`
// (src/components/rolling-number.css). A column that appears widens on the
// same tokens; tabular numerals keep every digit the same width. Reduced
// motion (the system setting or the in-app switch) shows the new value at
// once. The readable text is one string, so a count stays the count a test
// or a screen reader already reads.
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { cn } from "@/lib/cn";
import { MOTION_MS, prefersReducedMotion } from "@/lib/motion";

import "./rolling-number.css";

type Roll = "up" | "down" | "none";

interface Slot {
  key: number;
  ch: string;
  digit: number | null;
  gone: boolean;
  fresh: boolean;
}

function digitOf(ch: string | undefined): number | null {
  return ch !== undefined && ch >= "0" && ch <= "9" ? Number(ch) : null;
}

function numericValue(text: string): number | null {
  const digits = text.replace(/\D/g, "");
  if (!digits) return null;
  const value = Number(digits);
  return Number.isFinite(value) ? value : null;
}

function directionOf(before: string, after: string): Roll {
  if (prefersReducedMotion()) return "none";
  const from = numericValue(before);
  const to = numericValue(after);
  if (from === null || to === null || from === to) return "none";
  return to > from ? "up" : "down";
}

/** Columns lined up from the right, so the ones place stays put. A column
 * the new text does not have is kept one motion long while it closes. */
function slotsFor(before: string, after: string): Slot[] {
  const prev = [...before];
  const next = [...after];
  const count = Math.max(prev.length, next.length);
  const slots: Slot[] = [];
  for (let fromEnd = count - 1; fromEnd >= 0; fromEnd--) {
    const prevCh = prev[prev.length - 1 - fromEnd];
    const nextCh = next[next.length - 1 - fromEnd];
    if (nextCh === undefined) {
      slots.push({ key: fromEnd, ch: prevCh ?? "", digit: digitOf(prevCh), gone: true, fresh: false });
    } else {
      slots.push({
        key: fromEnd,
        ch: nextCh,
        digit: digitOf(nextCh),
        gone: false,
        fresh: prevCh === undefined,
      });
    }
  }
  return slots;
}

function place(el: HTMLElement, index: number, animate: boolean) {
  el.style.transition = animate ? "transform var(--transition-duration-enter) var(--ease-out-quint)" : "none";
  el.style.transform = `translateY(calc(${-index} * 1em))`;
}

function DigitStrip({ digit, direction }: { digit: number; direction: Roll }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(digit);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = shown.current;
    if (prefersReducedMotion() || direction === "none" || from === digit) {
      shown.current = digit;
      place(el, digit, false);
      return;
    }
    const up = direction === "up";
    const start = up ? from : from + 10;
    const end = up ? (digit >= from ? digit : digit + 10) : (digit <= from ? digit + 10 : digit);
    place(el, start, false);
    void el.offsetHeight;
    place(el, end, true);
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      shown.current = digit;
      place(el, digit, false);
    };
    const onEnd = (event: TransitionEvent) => {
      if (event.propertyName === "transform") finish();
    };
    el.addEventListener("transitionend", onEnd);
    const timer = window.setTimeout(finish, MOTION_MS.enter);
    return () => {
      el.removeEventListener("transitionend", onEnd);
      window.clearTimeout(timer);
    };
  }, [digit, direction]);
  return (
    <span className="rolling-digit-window">
      <span ref={ref} className="rolling-strip" data-rolling-strip="" />
    </span>
  );
}

function SlotView({ slot, direction }: { slot: Slot; direction: Roll }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !slot.fresh || slot.gone || prefersReducedMotion()) return;
    el.dataset.gone = "true";
    el.style.transition = "none";
    void el.offsetHeight;
    el.style.transition = "";
    delete el.dataset.gone;
  }, [slot.fresh, slot.gone]);
  return (
    <span ref={ref} className="rolling-slot" data-rolling-slot="" data-gone={slot.gone ? "true" : undefined}>
      <span className="rolling-slot-clip">
        {slot.digit === null ? (
          <span className="rolling-static" data-ch={slot.ch} />
        ) : (
          <DigitStrip digit={slot.digit} direction={slot.fresh || slot.gone ? "none" : direction} />
        )}
      </span>
    </span>
  );
}

export function RollingNumber({ value, className }: { value: string | number; className?: string }) {
  const text = String(value);
  const [prev, setPrev] = useState(text);
  const [slots, setSlots] = useState(() => slotsFor(text, text));
  const [direction, setDirection] = useState<Roll>("none");
  if (text !== prev) {
    setPrev(text);
    setSlots(slotsFor(prev, text));
    setDirection(directionOf(prev, text));
  }
  useEffect(() => {
    if (!slots.some((slot) => slot.gone)) return;
    if (prefersReducedMotion()) {
      setSlots((current) => current.filter((slot) => !slot.gone));
      return;
    }
    const timer = window.setTimeout(() => {
      setSlots((current) => current.filter((slot) => !slot.gone));
    }, MOTION_MS.enter);
    return () => window.clearTimeout(timer);
  }, [slots]);
  return (
    <span data-rolling-number="" className={cn("rolling-number", className)}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true" className="rolling-slots">
        {slots.map((slot) => <SlotView key={slot.key} slot={slot} direction={direction} />)}
      </span>
    </span>
  );
}
