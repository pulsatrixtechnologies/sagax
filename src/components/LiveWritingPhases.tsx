// The phases of a piece of writing, drawn at the top of its live bubble
// (D-20261209-004). Only what is known is shown: the bot's own phases and
// their states, the duration of a phase observed from start to end, the time
// the active phase has run on this page, and the words received so far.
// No bar and no percentage: the length of the piece is not known.
import { useEffect, useState } from "react";
import { Check, Circle, Loader2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { stepDuration } from "@/lib/step-label";
import type { WritingLive } from "@/lib/writing-live";

/** Words in the text received so far (a count of what arrived, not tokens). */
export function countWords(text: string): number {
  const found = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  return found ? found.length : 0;
}

/** `alone`: no word has arrived yet, so nothing sits under the phases to be set apart from. */
export function LiveWritingPhases({ writing, words, now: fixedNow, alone = false }: { writing: WritingLive; words: number; now?: number; alone?: boolean }) {
  const running = writing.phases.some((phase) => phase.state === "active");
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    if (!running || fixedNow !== undefined) return;
    setTick(Date.now());
    const timer = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running, fixedNow]);
  const now = fixedNow ?? tick;
  return (
    <div data-live-writing="" role="group" aria-label={t("chat.writing.phases")} className={cn("flex flex-col gap-1 text-[12px] leading-4", !alone && "mb-2 border-b border-hairline/40 pb-2")}>
      <ol className="flex flex-col gap-1">
        {writing.phases.map((phase, index) => {
          const since = writing.activeSince[index];
          const time = phase.state === "done"
            ? phase.durationMs === undefined ? undefined : stepDuration(phase.durationMs)
            : phase.state === "active" && since !== undefined ? stepDuration(Math.max(0, now - since)) : undefined;
          return (
            <li key={index} data-phase-state={phase.state} className={cn("flex items-center gap-2", phase.state === "waiting" ? "text-ink-tertiary" : phase.state === "done" ? "text-ink-secondary" : "text-ink")}>
              {phase.state === "done"
                ? <Check size={13} className="shrink-0 text-accent" aria-hidden="true" />
                : phase.state === "active"
                  ? <Loader2 size={13} className="shrink-0 animate-spin text-accent motion-reduce:animate-none" aria-hidden="true" />
                  : <Circle size={13} className="shrink-0" aria-hidden="true" />}
              <span className="min-w-0 flex-1 truncate">{phase.label}<span className="sr-only"> ({t(`chat.writing.state.${phase.state}`)})</span></span>
              {time && <span className="shrink-0 tabular-nums text-ink-tertiary">{time}</span>}
            </li>
          );
        })}
      </ol>
      {words > 0 && <div data-writing-words="" className="text-ink-tertiary tabular-nums">{t("chat.writing.words", { count: words })}</div>}
    </div>
  );
}
