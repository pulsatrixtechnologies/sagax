import { Loader2, Pause, Play, Square, Volume2 } from "lucide-react";
import { useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from "react";

import { useVoiceModeStatus } from "@/lib/voice-mode/api";
import { speaker } from "@/lib/tts";
import { READ_ALOUD_SPEEDS, type ReadAloudPlayback } from "@/lib/tts/read-aloud-playback";
import type { ReadPosition } from "@/lib/tts/read-aloud-timing";
import { useSpeech } from "@/lib/tts/useSpeech";
import type { ConfigStatus } from "@/state/store";
import { cn } from "@/lib/cn";
import { activeLocale, t } from "@/lib/i18n";
import { progressClip } from "@/lib/motion";
import { formatDictationTime } from "@/lib/composer-dictation";
import { MessageMenuItem } from "./MessageBar";
import { HOVER_ACTION_BUTTON, HOVER_ICON } from "./MessageHoverActions";
import { ReadAloudText } from "./ReadAloudText";

export type SpeakProps = {
  text: string;
  botId?: string;
  messageId: string;
  voiceId?: string;
  tts: ConfigStatus["tts"];
  localVoice: boolean;
};

/** The button and both message menus start or control the same reader. */
export function useSpeakAction({ text, botId, messageId, voiceId, tts, localVoice }: SpeakProps) {
  const speech = useSpeech();
  const status = useVoiceModeStatus(localVoice ? "" : botId ?? "");
  const mine = speech.messageId === messageId && speech.status !== "idle";
  const reader = mine ? speech.reader : undefined;
  const ready = mine || localVoice || status?.readAloud === true;
  const label = ready ? t(mine ? "chat.speak.stop" : "chat.speak.read")
    : !tts?.configured && (tts?.provider ?? "elevenlabs") === "elevenlabs" ? t("chat.speak.needsKey")
    : t(tts?.configured && !(voiceId || tts.voice) ? "chat.speak.needsVoice" : "chat.speak.needsSetup");

  const start = (from?: ReadPosition) => {
    if (ready) void speaker.speak(text, { botId, messageId, voiceId, readAloud: from ?? true });
  };
  const toggle = () => {
    if (mine) speaker.stop();
    else start();
  };
  return { label, ready, mine, reader, start, toggle, preparing: mine && speech.status === "preparing" };
}

export function SpeakButton({ text, botId, messageId, voiceId, tts, localVoice, ...ids }: SpeakProps) {
  const { label, ready, mine, reader, preparing, toggle } = useSpeakAction({ text, botId, messageId, voiceId, tts, localVoice });
  return (
    <button
      {...ids}
      type="button"
      data-read-aloud-trigger
      onClick={() => reader?.getSnapshot().status === "paused" ? reader.toggle() : toggle()}
      aria-busy={preparing || undefined}
      disabled={!ready}
      aria-label={t("chat.speak.read")}
      aria-pressed={mine}
      title={ready ? t("chat.speak.read") : label}
      className={cn(HOVER_ACTION_BUTTON, mine && "text-accent-text")}
    >
      {preparing ? <Loader2 {...HOVER_ICON} className="read-aloud-loading" aria-hidden /> : <Volume2 {...HOVER_ICON} aria-hidden />}
    </button>
  );
}

export function SpeakMenuItem(props: SpeakProps) {
  const { label, ready, mine, toggle } = useSpeakAction(props);
  return (
    <MessageMenuItem
      label={label}
      disabled={!ready}
      active={mine}
      onSelect={toggle}
      icon={mine ? <Square {...HOVER_ICON} className="fill-current" /> : <Volume2 {...HOVER_ICON} />}
    />
  );
}

export function SpeakText({ controls, children }: { controls?: SpeakProps; children: ReactNode }) {
  return controls ? <SpeakableText controls={controls}>{children}</SpeakableText> : children;
}

function SpeakableText({ controls, children }: { controls: SpeakProps; children: ReactNode }) {
  const { ready, reader } = useSpeakAction(controls);
  return <ReadAloudText enabled={ready} reader={reader}>{children}</ReadAloudText>;
}

export function SpeakPlayer({ messageId }: { messageId: string }) {
  const speech = useSpeech();
  if (speech.messageId !== messageId) return null;
  if (speech.status === "idle" && speech.error) {
    return <p role="alert" className="text-xs text-ink-secondary" title={speech.error}>{t("chat.speak.couldNotPlay")}</p>;
  }
  return speech.reader ? <Player reader={speech.reader} /> : null;
}

function Player({ reader }: { reader: ReadAloudPlayback }) {
  const { status, speed, time, duration } = useSyncExternalStore(reader.subscribe, reader.getSnapshot, reader.getSnapshot);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = panel.current;
    return () => {
      if (node?.contains(document.activeElement)) {
        node.closest("[data-read-aloud-row]")?.querySelector<HTMLElement>("[data-read-aloud-trigger]")?.focus();
      }
    };
  }, []);
  const playing = status === "playing";
  const loading = status === "loading";
  const clock = `${formatDictationTime(time / speed)} / ${duration ? formatDictationTime(duration / speed) : "--:--"}`;
  const speedLabel = `${new Intl.NumberFormat(activeLocale()).format(speed)}×`;
  const seekLabel = t("chat.speak.seek");
  const playLabel = t(loading ? "chat.speak.loading" : playing ? "chat.speak.pause" : "chat.speak.play");

  return (
    <div
      ref={panel}
      data-read-aloud-player
      role="group"
      aria-label={t("chat.speak.read")}
      className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-full border border-hairline bg-elevated p-1 text-ink [box-shadow:var(--menu-shadow)]"
      onKeyDown={(event) => {
        if (event.key === "Escape") { event.stopPropagation(); speaker.stop(); }
      }}
    >
      <button
        type="button" aria-label={playLabel} title={playLabel} aria-disabled={loading || undefined}
        onClick={() => reader.toggle()}
        className="grid size-[30px] shrink-0 place-items-center rounded-full bg-ink text-app hover:opacity-85 focus-visible:ring-2 focus-visible:ring-focus"
      >
        {loading ? <Loader2 size={13} className="read-aloud-loading" aria-hidden /> : playing ? <Pause size={13} className="fill-current stroke-none" aria-hidden /> : <Play size={13} className="fill-current stroke-none" aria-hidden />}
      </button>
      <label className="relative flex h-6 w-[120px] min-w-10 items-center rounded-full focus-within:ring-2 focus-within:ring-focus">
        <span className="pointer-events-none relative block h-1 w-full rounded-full bg-ink/15" aria-hidden>
          <span className="absolute inset-0 rounded-full bg-ink-secondary" style={{ clipPath: progressClip(time / duration * 100) }} />
        </span>
        <input
          type="range" aria-label={seekLabel} aria-valuetext={clock} title={seekLabel}
          value={Math.min(time, duration)} min={0} max={duration} step="any" disabled={!duration}
          onChange={(event) => reader.seekTime(event.currentTarget.valueAsNumber)}
          className="absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0"
        />
      </label>
      <span className="shrink-0 text-xs whitespace-nowrap tabular-nums text-ink-secondary">{clock}</span>
      <button
        type="button" aria-label={`${t("chat.speak.speed")} ${speedLabel}`}
        onClick={() => reader.changeSpeed(READ_ALOUD_SPEEDS[(READ_ALOUD_SPEEDS.findIndex((rate) => rate === speed) + 1) % READ_ALOUD_SPEEDS.length]!)}
        className="h-7 min-w-11 shrink-0 rounded-full bg-raised px-2 text-xs font-medium tabular-nums hover:bg-raised-hover focus-visible:ring-2 focus-visible:ring-focus"
      >{speedLabel}</button>
      <button
        type="button" aria-label={t("chat.speak.stop")} title={t("chat.speak.stop")} onClick={() => speaker.stop()}
        className="grid size-[30px] shrink-0 place-items-center rounded-full hover:bg-raised-hover focus-visible:ring-2 focus-visible:ring-focus"
      ><Square size={12} className="fill-current" aria-hidden /></button>
    </div>
  );
}
