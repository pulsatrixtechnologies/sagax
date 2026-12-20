import { useEffect, useRef, useState } from "react";
import { ArrowUp, Pause, Play, Trash2 } from "lucide-react";
import { formatDictationTime } from "@/lib/composer-dictation";
import { t } from "@/lib/i18n";
import { VoiceNoteWaveform } from "../ComposerControls";
import type { useVoiceNoteRecorder } from "../useVoiceNoteRecorder";

export function VoiceMessagePreview({ preview, discard, send }: {
  preview: NonNullable<ReturnType<typeof useVoiceNoteRecorder>["preview"]>;
  discard: () => void;
  send?: () => void;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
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
    <div data-audio-preview="" className="mx-3 mb-2 flex items-center gap-3 rounded-full border border-circle-ring bg-circle px-4 py-2 text-ink">
      <audio ref={audio} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)} onError={() => setFailed(true)} />
      <button type="button" onClick={discard} aria-label={t("composer.voiceNote.cancel")}><Trash2 size={17} /></button>
      {!failed && <button type="button" aria-label={t(playing ? "chat.voiceNote.pause" : "chat.voiceNote.play")}
        onClick={() => {
          const player = audio.current!;
          if (player.paused) void player.play().catch(() => setFailed(true));
          else player.pause();
        }}>
        {playing ? <Pause size={18} /> : <Play size={18} />}
      </button>}
      <VoiceNoteWaveform bars={preview.bars} preview />
      <span className="text-sm">{formatDictationTime(preview.durationMs / 1000)}</span>
      {send && <button type="button" onClick={send} aria-label={t("composer.voiceNote.send")}
        className="grid size-9 place-items-center rounded-full bg-accent text-accent-ink"><ArrowUp size={18} /></button>}
    </div>
  );
}
