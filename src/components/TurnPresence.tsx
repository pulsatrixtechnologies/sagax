// Left-edge tail: the bot's activity line while it works (BotActivityIndicator:
// dots and a rotating phrase while it thinks, its mascot and "Typing…" while
// answer text arrives). The moment there is an answer, the line is gone while
// the canonical transcript row performs the settle-in animation above it.
// D-20261204-015: the line holds the conversation's small Stop, shown while
// the pointer is over the line or it has the keyboard focus, always on a touch
// screen. The phone pill layout places the same Stop in the composer.
import { useSharedClock } from "@/lib/shared-clock";
import { createContext, useEffect, useRef, useState } from "react";
import type { WireTurnTiming } from "../../shared/wire";
import { Square } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { SMALL_STOP_BUTTON, SMALL_STOP_ICON } from "@/lib/circle-button";
import { useStreamSelector } from "@/state/store-selector";
import { useStreamReplies } from "@/lib/stream-replies-preference";
import { liveReplyText } from "@/components/LiveReply";
import type { BotAvatarProps } from "@/components/Avatar";
import { BotActivityIndicator, THINKING_PHASE } from "@/components/BotActivityIndicator";
import { WorkingTimer } from "@/components/WorkingIndicator";
import { UiMovable } from "./ui-customize";
import { WorkingPill } from "./WorkingPill";
import type { WorkingStep } from "../../shared/working-step";
import { quietAgeLabel } from "@/lib/working-step";

// what the line needs of its thread's stream: nothing, text not shown yet,
// or words that opened a bubble (LiveReply). The bot's words are never drawn
// in this line (#4437): they are a bubble from the first word.
const NO_STREAM = Symbol("none");
const STREAM_TEXT = Symbol("text");
const STREAM_BUBBLE = Symbol("bubble");

/** 2026-10-29: "last output 2 min ago" once a named step runs a while. */
function QuietAge({ since, pill }: { since: number; pill?: boolean }) {
  const now = useSharedClock(15_000);
  const label = quietAgeLabel(since, now);
  if (!label) return null;
  return <span data-testid="turn-quiet-age" className={cn("text-[11.5px]", pill ? "text-ink" : "text-ink-tertiary")}>· {label}</span>;
}

export const ComposerTurnStop = createContext<(() => void) | undefined>(undefined);

/** D-20261204-015: the small Stop beside a working line. Its parent carries
 * `group/turn` and takes the pointer (`pointer-events-auto` inside the chat's
 * dock): the Stop shows while the pointer is over the line or the keyboard is
 * on it, and always on a touch screen, which has no hover. A finger gets a
 * wider target than the 20px disc. */
export function TurnStopButton({ onStop, composer }: { onStop: () => void; composer?: boolean }) {
  return (
    <button
      type="button"
      data-turn-stop=""
      onClick={onStop}
      aria-label={t("chat.stopTurn")}
      title={t("chat.stop")}
      className={cn(
        composer ? "grid size-11 shrink-0 place-items-center rounded-full bg-accent text-accent-ink hover:brightness-90 focus-visible:ring-2 focus-visible:ring-focus" : SMALL_STOP_BUTTON,
        !composer && "relative opacity-0 transition-opacity after:absolute after:-inset-1.5 focus-visible:opacity-100 group-hover/turn:opacity-100 group-focus-within/turn:opacity-100 touch:opacity-100 motion-reduce:transition-none",
      )}
    >
      <Square size={composer ? 16 : SMALL_STOP_ICON} className="fill-current" aria-hidden="true" />
    </button>
  );
}

export function TurnPresence({
  bot,
  pill,
  step,
  visible,
  label,
  phrases,
  phase,
  seed = "",
  answering = false,
  since = null,
  timing,
  ultracode = false,
  streamThreadId = null,
  typing,
  quietSince = null,
  onStop,
}: {
  pill?: boolean;
  step?: WorkingStep;
  bot: BotAvatarProps["bot"];
  visible: boolean;
  /** a single plain label (a tool step); `phrases` wins over it */
  label?: string;
  /** the current step's phrases, plain label first */
  phrases?: readonly string[];
  /** stable key for the current step. A new step starts over at its first phrase. */
  phase?: string;
  /** turn identity, so one turn always reads the same and two turns differ */
  seed?: string;
  answering?: boolean;
  /** Turn start (epoch ms). The elapsed readout counts from this while thinking. */
  since?: number | null;
  timing?: WireTurnTiming;
  /** Ultracode effort: purple activity shimmer while the turn runs. */
  ultracode?: boolean;
  /** the thread whose in-flight answer text (useStreaming) means typing */
  streamThreadId?: string | null;
  /** forces typing on or off (tests, gallery); otherwise read from the stream */
  typing?: boolean;
  /** When the named step started (LiveActivityPhrases.stepSince): the line
   * adds how long nothing has come out once it runs a while. */
  quietSince?: number | null;
  /** Stops the conversation's running turn, the composer's own path (Escape,
   * a typed "stop"); absent where the person cannot stop it. */
  onStop?: () => void;
}) {
  // what this line needs of its thread's stream: the text itself only while
  // the line draws it; another bot's stream, or a new word of a bubble, does
  // not render it (#3624)
  const streamed = useStreamSelector((stream): symbol => {
    const raw = streamThreadId ? stream.streaming[streamThreadId] : undefined;
    if (!raw) return NO_STREAM;
    return liveReplyText(raw).trim() ? STREAM_BUBBLE : STREAM_TEXT;
  });
  const streamingText = streamed !== NO_STREAM;
  const replies = useStreamReplies() && typing === undefined;
  const mode = (typing ?? streamingText) ? "typing" : "thinking";
  // the words themselves are on screen (LiveReply): no "Typing…" line under them
  const liveReply = replies && streamed === STREAM_BUBBLE;
  const present = visible;
  const [mounted, setMounted] = useState(present);
  const [presencePhase, setPhase] = useState<"think" | "answer" | "out">(answering ? "answer" : "think");
  const wasAnswering = useRef(answering);

  useEffect(() => {
    if (present) {
      setMounted(true);
      setPhase(answering ? "answer" : "think");
      wasAnswering.current = answering;
      return;
    }
    if (!mounted) return;
    const handoff = wasAnswering.current;
    wasAnswering.current = false;
    if (handoff) {
      setMounted(false);
      return;
    }
    setPhase("out");
    const timer = setTimeout(() => setMounted(false), 280);
    return () => clearTimeout(timer);
  }, [present, answering, mounted]);

  // Drawn in the commit that makes it visible, not a frame later: the rows above it take their places once. Until
  // the effect above has run, a line becoming visible enters as a fresh one would, whatever it last left.
  if (!mounted && !present) return null;
  const phaseNow = !mounted ? (answering ? "answer" : "think") : presencePhase;
  // a line on its way out stops nothing
  const stop = phaseNow === "think" ? onStop : undefined;
  // the words are on screen (LiveReply): the line steps aside, and its Stop
  // stays where the line was for the rest of the turn, revealed the same way
  // over that whole band (D-20261204-015; the bar's circle used to stay the
  // whole turn)
  const stalled = timing?.stalledAt != null && timing.stalledAt >= (since ?? 0);
  if (liveReply && !stalled) {
    return stop ? (
      <div data-turn-stop-only="" className="turn-presence flex flex-col items-start">
        <div className="group/turn pointer-events-auto flex h-5 w-full items-center">
          <TurnStopButton onStop={stop} />
        </div>
      </div>
    ) : null;
  }
  const showWorking = phaseNow !== "answer";
  const startup = mode === "thinking" && phase === THINKING_PHASE && timing?.wakeAt !== undefined
    ? timing.launchingAt !== undefined ? { key: "chat.activity.startEngine" as const, at: timing.launchingAt }
      : timing.toolsAt !== undefined ? { key: "chat.activity.connectTools" as const, at: timing.toolsAt }
        : { key: "chat.activity.wake" as const, at: timing.wakeAt }
    : undefined;
  const clock = startup?.at ?? since;
  const list = phrases && phrases.length > 0 ? phrases : label ? [label] : undefined;
  return (
    <div className={cn("turn-presence flex flex-col items-start", ultracode && visible && "ultracode-active")}>
      {showWorking && (
        <div
          className={cn(
            "flex items-center gap-2",
            pill && "max-w-full flex-wrap",
            stop && "group/turn pointer-events-auto",
            phaseNow === "think" && "turn-mascot-in",
            phaseNow === "out" && "turn-mascot-out",
          )}
        >
          {pill ? (
            <UiMovable zoneId="conversationHeader" id="duetWorking" label={t("chat.activity.working")} className="pointer-events-auto" inertContent>
              <WorkingPill key={phase} step={stalled || mode === "typing" ? undefined : step}
                label={stalled ? t("chat.step.noProgress") : mode === "typing" ? t("chat.presence.typing")
                  : phase === THINKING_PHASE ? undefined : list?.[0]} />
            </UiMovable>
          ) : <BotActivityIndicator
            bot={bot}
            mode={stalled ? "thinking" : mode}
            phrases={stalled ? [t("chat.step.noProgress")] : startup ? [t(startup.key)] : list}
            phase={stalled ? "stalled" : startup?.key ?? phase ?? (list ? `label:${list[0]}` : THINKING_PHASE)}
            seed={seed}
            ultracode={ultracode}
            active={phaseNow === "think"}
          />}
          {!pill && phaseNow === "think" && clock != null && (
            <WorkingTimer since={clock} className="shrink-0 whitespace-nowrap text-[11.5px] text-ink-tertiary" />
          )}
          {phaseNow === "think" && (stalled || mode === "thinking") && (quietSince != null || stalled) && <QuietAge pill={pill} since={Math.max(quietSince ?? 0, timing?.progressAt ?? 0)} />}
          {stop && <TurnStopButton onStop={stop} />}
        </div>
      )}
    </div>
  );
}
