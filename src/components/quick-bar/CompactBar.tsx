import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ArrowUp, Mic, MicOff, Phone } from "lucide-react";
import { t } from "@/lib/i18n";
import { CTA_CIRCLE } from "@/lib/voice-cta";
import { formatDictationTime } from "@/lib/composer-dictation";
import { accentInk } from "@/lib/brand";
import { mascotHex } from "@/lib/mascot";
import { phaseLabel } from "@/lib/voice-mode/call-labels";
import { BotAvatar } from "../Avatar";
import { QuickMic } from "./QuickMic";
import { BAR_MAX, barWidth, type PointState } from "./pointOverlay";
import type { Choice, QuickView } from "./protocol";
import "./point-overlay.css";

type Input = NonNullable<Window["quickPanel"]>["input"];

// The wave's bars: each one's height and its phase in the 900 ms swing, so they never move together.
const WAVE = [[6, 0], [12, 220], [20, 90], [14, 310], [22, 140], [10, 400], [16, 60], [8, 260], [5, 180]] as const;

/** A bar's height for a level of 0..1 (the call's live dots, the mic's meter): a silent bar stays a small tick. */
function waveScale(levels: readonly number[], index: number): string {
  const level = Math.max(0, Math.min(1, levels[Math.floor(index * levels.length / WAVE.length)] ?? 0));
  return `scaleY(${Math.round((0.2 + 0.8 * level) * 100) / 100})`;
}

/** What the bar announces besides a finished dictation. Never the words still coming in. */
function barLiveStatus(sent: boolean, asking: string, onCall: boolean, phase: string): string {
  if (sent) return asking;
  if (onCall) return phase;
  return "";
}

/** The one Quick bar (D-20261217-018): the compact pill of the reference design. The Quick bar's window and the
 * point layer both draw it in the same frame, so it shows at the same place in both (D-20261217-017). */
export function CompactBar({ bot, voice, state, input, draft, setDraft, send, placeholder, field, fieldClick, bar, avatar, top, wide, finish }: {
  bot: Choice;
  voice?: QuickView["voice"];
  /** The field, the listening row (a call, or the mic dictating), or who is asked after a send from the layer. */
  state: PointState;
  input: Input;
  draft: string;
  setDraft: (text: string) => void;
  send: (text: string) => void;
  placeholder: string;
  field?: RefObject<HTMLInputElement | null>;
  /** A click in the field, in the Quick bar's window: it closes the bot list. */
  fieldClick?: () => void;
  bar?: RefObject<HTMLDivElement | null>;
  /** The avatar's own press, in the Quick bar's window: the bot list, or during a call interrupt or minimize. */
  avatar?: { label: string; title?: string; expanded?: boolean; press: () => void };
  /** Drawn inside the bar above its row: the picks, as chips. */
  top?: ReactNode;
  /** Something hangs under the bar: it takes its widest size, the width of what is under it. */
  wide?: boolean;
  /** The words the mic is taking can be sent at once, without a stop first. */
  finish?: boolean;
}) {
  const own = useRef<HTMLDivElement>(null);
  const root = bar ?? own;
  const fitRef = useRef<HTMLSpanElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState<number>();
  const color = mascotHex(bot.color);
  const call = voice?.call;
  const dictation = voice?.dictation;
  const dictating = Boolean(dictation && dictation.phase !== "idle");
  const listening = state === "listening" && Boolean(call || dictating);
  const sent = state === "sending";
  // The bar fits what it says: its fixed parts plus the line's own width, in the reference's 24 px steps,
  // set as a width so the change slides (fitWidth 220 ms) instead of jumping.
  useLayoutEffect(() => {
    const box = root.current, fit = fitRef.current, measure = measureRef.current;
    if (!box || !fit || !measure) return;
    const pad = Number.parseFloat(getComputedStyle(fit).paddingLeft) || 0;
    setWidth(barWidth(box.offsetWidth - fit.clientWidth + pad + measure.offsetWidth));
    // The newest words stay in sight when they run past the bar's widest.
    if (fit.dataset.words !== undefined) fit.scrollLeft = fit.scrollWidth;
  });
  // The mic's words sent at once: the stop is asked now, the send waits for the words.
  const pending = useRef(false);
  const words = dictation?.text;
  const error = voice?.error;
  useEffect(() => {
    if (dictating || !pending.current) return;
    pending.current = false;
    if (!error) send(words ?? draft);
  }, [dictating, words, draft, send, error]);
  // The wave follows the voice the page hears (the call's dots, the mic's meter); it swings by itself without them.
  const levels = call ? voice?.dots : dictation?.levels;
  const heard = levels?.length ? levels : undefined;
  // While the mic listens, the words show as they come (else the draft), and the time runs while it records, as the
  // large bar's field and chip showed them; Listening or Transcribing until a word is there.
  const heardWords = call ? "" : (dictation?.text || draft).trim();
  const label = call ? (call.phase === "ended" && call.note ? call.note : phaseLabel(call.phase, call.muted))
    : heardWords || t(dictation?.phase === "processing" ? "composer.dictation.processing" : "voiceMode.listening");
  const time = !call && dictation?.phase === "recording" ? formatDictationTime(dictation.seconds) : undefined;
  const lineText = sent ? t("quickBar.pick.asking", { name: bot.name }) : "";
  // Partials stay on screen and out of any live region. Only the phrase kept
  // when the mic stops is announced, plus the call's phase and "Asking".
  const finalPhrase = dictation?.final ?? "";
  const statusText = barLiveStatus(sent, lineText, Boolean(call), label);
  const live = call && !sent ? "" : undefined;
  const face = <BotAvatar bot={bot} size={30} state="idle" animated={false} />;
  const end = <button type="button" data-voice-end className="point-btn point-end" aria-label={t("voiceMode.end")}
    onClick={() => input({ kind: "call", botId: bot.id, action: "end" })}><Phone size={18} className="rotate-[135deg]" /></button>;
  const size = wide ? BAR_MAX : width;
  return (
    <div ref={root} data-point-bar data-state={state} className="point-bar" style={size ? { width: size } : undefined}>
      <span className="sr-only" aria-live="polite" aria-atomic="true" data-bar-status>{statusText}</span>
      <span className="sr-only" aria-live="polite" aria-atomic="true" data-dictation-final>{finalPhrase}</span>
      {top}
      <form className="point-row" onSubmit={event => {
        event.preventDefault();
        if (!dictating) send(draft);
      }}>
        {avatar ? <button type="button" className="point-avatar" data-live={live} data-voice-avatar={call ? "" : undefined}
          aria-label={avatar.label} aria-expanded={avatar.expanded} title={avatar.title} onClick={avatar.press}>{face}</button>
          : <span className="point-avatar" data-live={live}>{face}</span>}
        {listening ? <>
          <span className="point-wave" data-levels={heard ? "" : undefined} aria-hidden>{WAVE.map(([height, delay], index) =>
            <i key={index} style={heard ? { height, transform: waveScale(heard, index) } : { height, animationDelay: `-${delay}ms` }} />)}</span>
          <span ref={fitRef} className="point-call-label" data-words={heardWords ? "" : undefined} aria-hidden={call ? true : undefined}>
            {heardWords ? <span data-dictation-words>{label}</span> : label}
            <span ref={measureRef} className="point-measure" aria-hidden>{label}</span></span>
          {time && <span role="timer" data-dictation-time className="point-time">{time}</span>}
          {call ? <>
            <button type="button" data-voice-mute aria-pressed={call.muted} className="point-btn"
              aria-label={t(call.muted ? "voiceMode.unmute" : "voiceMode.mute")}
              onClick={() => input({ kind: "call", botId: bot.id, action: call.muted ? "unmute" : "mute" })}>
              {call.muted ? <MicOff size={19} /> : <Mic size={19} />}
            </button>
            {end}
          </> : <>
            <button type="button" className="point-btn point-voice" aria-label={t("composer.dictation.stop")}
              onClick={() => input({ kind: "dictate", botId: bot.id, action: "stop" })}><Mic size={19} /></button>
            {finish && dictation?.phase === "recording" && <button type="button" data-dictation-send className="point-btn"
              aria-label={t("composer.send.message")} style={{ backgroundColor: color, color: accentInk(color) }}
              onClick={() => {
                pending.current = true;
                input({ kind: "dictate", botId: bot.id, action: "stop" });
              }}><ArrowUp size={19} /></button>}
          </>}
        </> : <>
          {sent ? <span ref={fitRef} className="point-line" aria-hidden="true">
            <span data-line>{lineText}</span>
            <span ref={measureRef} className="point-measure" aria-hidden>{lineText}</span>
          </span> : <span ref={fitRef} className="point-fit">
            <input ref={field} className="point-field" value={draft} placeholder={placeholder} aria-label={placeholder}
              autoComplete="off" style={{ caretColor: color }} onClick={fieldClick} onChange={event => setDraft(event.target.value)} />
            <span ref={measureRef} className="point-measure" aria-hidden>{draft || placeholder}</span>
          </span>}
          {/* A call still running (thinking after a send) can still be ended, as before. */}
          {call && end}
        </>}
        {/* The mic stays mounted while it dictates: its hold and ⌘D release the dictation they started. */}
        {voice && !call && <QuickMic key={bot.id} voice={voice} bot={bot} draft={draft} input={input} />}
        {!listening && !sent && draft.trim() && <button type="submit" className={CTA_CIRCLE} aria-label={t("floatingBots.send")}
          style={{ backgroundColor: color, color: accentInk(color) }}><ArrowUp size={19} /></button>}
      </form>
    </div>
  );
}
