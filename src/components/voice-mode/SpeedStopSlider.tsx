// The call speed control: one thumb, a stop for each speed the provider
// announces, the value said to the right by the panel. Arrow keys move one
// stop. A pointer snaps to the nearest stop. No hooks: the settings panel
// stays a plain function the static tests can call.
import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";

import { speedLabel } from "@/lib/voice-mode/settings";
import { cn } from "@/lib/cn";
import {
  SPEED_STOP_PAD,
  adjacentSpeedStop,
  speedStopAtPointer,
  speedStopShare,
} from "@/lib/voice-mode/speed-stops";

export function SpeedStopSlider({
  speeds,
  value,
  label,
  valueText,
  accent,
  onChange,
}: {
  speeds: readonly number[];
  value: number;
  label: string;
  valueText: string;
  accent: string;
  onChange?: (next: number) => void;
}) {
  const sorted = [...speeds].sort((a, b) => a - b);
  const share = speedStopShare(sorted, value);
  const center = `calc(${SPEED_STOP_PAD}px + ${share} * (100% - ${SPEED_STOP_PAD * 2}px))`;
  const commit = (next: number) => { if (next !== value) onChange?.(next); };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    let rtl = false;
    try {
      rtl = typeof getComputedStyle === "function" && getComputedStyle(event.currentTarget).direction === "rtl";
    } catch { rtl = false; }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      commit(event.key === "Home" ? sorted[0]! : sorted[sorted.length - 1]!);
      return;
    }
    const horizontal = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const vertical = event.key === "ArrowUp" || event.key === "PageUp" ? 1 : event.key === "ArrowDown" || event.key === "PageDown" ? -1 : 0;
    const direction = (horizontal ? (rtl ? -horizontal : horizontal) : vertical) as -1 | 0 | 1;
    if (!direction) return;
    event.preventDefault();
    commit(adjacentSpeedStop(sorted, value, direction));
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!onChange || event.button !== 0 || event.isPrimary === false) return;
    const track = event.currentTarget;
    event.preventDefault();
    track.focus({ preventScroll: true });
    if (typeof track.setPointerCapture === "function") track.setPointerCapture(event.pointerId);
    let rtl = false;
    try {
      rtl = typeof getComputedStyle === "function" && getComputedStyle(track).direction === "rtl";
    } catch { rtl = false; }
    let current = value;
    const pick = (clientX: number) => {
      const next = speedStopAtPointer(sorted, clientX, track.getBoundingClientRect(), rtl);
      if (next !== current) {
        current = next;
        onChange(next);
      }
    };
    pick(event.clientX);
    const move = (ev: PointerEvent) => { if (ev.pointerId === event.pointerId) pick(ev.clientX); };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== event.pointerId) return;
      track.removeEventListener("lostpointercapture", up);
      track.removeEventListener("pointermove", move);
      track.removeEventListener("pointerup", up);
      track.removeEventListener("pointercancel", up);
    };
    track.addEventListener("lostpointercapture", up);
    track.addEventListener("pointermove", move);
    track.addEventListener("pointerup", up);
    track.addEventListener("pointercancel", up);
  };

  return (
    <div
      role="slider"
      tabIndex={onChange ? 0 : -1}
      aria-disabled={!onChange}
      aria-label={label}
      aria-orientation="horizontal"
      aria-valuemin={sorted[0]}
      aria-valuemax={sorted[sorted.length - 1]}
      aria-valuenow={value}
      aria-valuetext={valueText}
      data-voice-speed-slider=""
      data-voice-list="speed"
      onKeyDown={onChange && onKeyDown}
      onPointerDown={onPointerDown}
      className="relative h-7 min-h-7 min-w-0 flex-1 cursor-pointer touch-none select-none aria-disabled:cursor-default aria-disabled:opacity-50 rounded-full bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 start-0 rounded-full"
        style={{ width: `calc(${share} * (100% - ${SPEED_STOP_PAD * 2}px) + ${SPEED_STOP_PAD * 2}px)`, background: accent }}
      />
      {sorted.map((stop) => {
        const at = speedStopShare(sorted, stop);
        const filled = stop <= value + 1e-6;
        return (
          <span
            key={stop}
            aria-hidden
            data-voice-speed-stop={stop}
            title={speedLabel(stop)}
            className={cn(
              "absolute top-1/2 size-[5px] before:absolute before:-inset-2 -translate-x-1/2 rtl:translate-x-1/2 -translate-y-1/2 rounded-full",
              filled ? "bg-ink/70" : "bg-ink-tertiary",
            )}
            style={{ insetInlineStart: `calc(${SPEED_STOP_PAD}px + ${at} * (100% - ${SPEED_STOP_PAD * 2}px))` }}
          />
        );
      })}
      <div
        aria-hidden
        className="pointer-events-none absolute top-[2px] size-6 -translate-x-1/2 rtl:translate-x-1/2 rounded-full bg-control shadow-sm"
        style={{ insetInlineStart: center }}
      />
    </div>
  );
}
