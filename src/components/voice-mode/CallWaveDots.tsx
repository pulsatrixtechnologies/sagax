// The call bar's waveform: one row of dots in the mascot's colour. The level
// is the call's existing analysers. Motion fades a trail; reduced motion
// shows the current level and does not transition.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { MOTION_MS, prefersReducedMotion } from "@/lib/motion";
import { WAVE_DOTS, fadeDots, sampleCallDots, waveDotOpacity } from "@/lib/voice-mode/wave-dots";

type TimeAnalyser = { getByteTimeDomainData(data: Uint8Array<ArrayBuffer>): void };

function subscribeReducedMotion(onChange: () => void): () => void {
  const media = typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : null;
  media?.addEventListener("change", onChange);
  const observer = typeof MutationObserver !== "undefined" && typeof document !== "undefined"
    ? new MutationObserver(onChange)
    : null;
  observer?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-reduced-motion"] });
  return () => {
    media?.removeEventListener("change", onChange);
    observer?.disconnect();
  };
}

export function CallWaveDots({
  analysers,
  quiet,
  muted,
  color,
  levels,
}: {
  analysers: { mic: TimeAnalyser | null; bot: TimeAnalyser | null };
  quiet: boolean;
  muted: boolean;
  /** Mascot colour (a hex from the bot). */
  color: string;
  /** Gallery and tests: a frozen row, no sampler. */
  levels?: readonly number[];
}) {
  const reduced = useSyncExternalStore(subscribeReducedMotion, prefersReducedMotion, () => false);
  const frozen = useMemo(
    () => (levels ? Array.from({ length: WAVE_DOTS }, (_, index) => levels[index] ?? 0) : null),
    [levels],
  );
  const [shown, setShown] = useState<number[]>(() => frozen ?? Array.from({ length: WAVE_DOTS }, () => 0));
  const previous = useRef<number[] | null>(null);

  useEffect(() => {
    if (frozen) {
      previous.current = null;
      setShown(frozen);
      return;
    }
    const tick = () => {
      const still = prefersReducedMotion();
      const next = sampleCallDots(analysers, quiet, muted);
      const faded = fadeDots(next, previous.current, still);
      previous.current = still ? null : faded;
      setShown((current) => current.length === faded.length && current.every((value, index) => value === faded[index]) ? current : faded);
    };
    tick();
    const timer = window.setInterval(tick, MOTION_MS.instant);
    return () => window.clearInterval(timer);
  }, [analysers, quiet, muted, frozen, reduced]);

  return (
    <span className="flex min-w-0 flex-1 items-center justify-center gap-1 overflow-hidden" data-voice-waveform aria-hidden="true">
      {shown.map((level, index) => (
        <span
          key={index}
          data-voice-wave-dot=""
          className="size-[3px] shrink-0 rounded-full transition-opacity duration-micro ease-out-quint motion-reduce:transition-none"
          style={{ backgroundColor: color, opacity: waveDotOpacity(level), transition: reduced ? "none" : undefined }}
        />
      ))}
    </span>
  );
}
