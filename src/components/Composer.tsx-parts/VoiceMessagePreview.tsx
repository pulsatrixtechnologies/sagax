import { useEffect, useRef, useState } from "react";
import { ArrowUp, Pause, Play, Trash2 } from "lucide-react";
import { formatDictationTime } from "@/lib/composer-dictation";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { CTA_CIRCLE } from "@/lib/voice-cta";
import { SECONDARY_CIRCLE, VoiceNoteWaveform } from "../ComposerControls";
import type { useVoiceNoteRecorder } from "../useVoiceNoteRecorder";

export function VoiceMessagePreview({ preview, discard, send }: {
  preview: NonNullable<ReturnType<typeof useVoiceNoteRecorder>["preview"]>;
  discard: () => void;
  send?: () => void;
}) {
  const play = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const playLabel = t(playing ? "chat.voiceNote.pause" : "chat.voiceNote.play");
  useEffect(() => {
    (failed ? cancel : play).current?.focus();
  }, [failed]);
  useEffect(() => {
    const player = audio.current!;
    const url = URL.createObjectURL(preview.file);
    player.src = url;
    return () => {
      player.pause();
      URL.revokeObjectURL(url);
    };
  }, [preview.file]);
  return (
    <div data-audio-preview="" role="group" aria-label={t("chat.voiceNote.label")}
      className="mx-3 mb-2 flex items-center gap-1 rounded-full border border-circle-ring bg-circle px-2 py-1 text-ink"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        discard();
      }}>
      <audio ref={audio} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)} onError={() => setFailed(true)} />
      <button ref={cancel} type="button" className={cn(SECONDARY_CIRCLE, "size-11")} title={t("composer.voiceNote.cancelHint")} onClick={discard} aria-label={t("composer.voiceNote.cancel")}><Trash2 size={17} /></button>
      {!failed && <button ref={play} type="button" className={cn(SECONDARY_CIRCLE, "size-11")} title={playLabel} aria-label={playLabel}
        onClick={() => {
          const player = audio.current!;
          if (player.paused) void player.play().catch(() => setFailed(true));
          else player.pause();
        }}>
        {playing ? <Pause size={18} /> : <Play size={18} />}
      </button>}
      <VoiceNoteWaveform bars={preview.bars} preview />
      <span className="text-sm">{formatDictationTime(preview.durationMs / 1000)}</span>
      {send && <button type="button" onClick={send} title={t("composer.voiceNote.send")} aria-label={t("composer.voiceNote.send")}
        className={cn(CTA_CIRCLE, "size-11 bg-accent text-accent-ink")}><ArrowUp size={18} /></button>}
    </div>
  );
}
