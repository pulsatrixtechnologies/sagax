// The realtime call engine publishes the call state to the pill and mascot.
import { useEffect, useMemo, useState } from "react";

import type { Bot } from "@/state/store";
import { endCall } from "@/lib/call";
import type { CallState } from "@/lib/voice-mode/call-machine";
import { readCallSettings } from "@/lib/voice-mode/call-settings";
import { readVoiceModeSettings, useVoiceModeSettings, voiceSettingsForBot } from "@/lib/voice-mode/settings";
import { onVoiceKeyEvent, voiceModeRealtimeUrl } from "@/lib/voice-mode/api";
import { voiceKeyFallbackNote } from "@/lib/voice-mode/failure";
import { t } from "@/lib/i18n";
import { publishLiveCall, retractLiveCall, type LiveCallData, type LiveCallMetrics, type LiveCallTranscriptLine } from "@/lib/voice-mode/live-call-store";
import { RealtimeVoiceCall } from "@/lib/voice-mode/realtime-call";
import { noteVoiceCallEnded, noteVoiceCallRunning } from "@/lib/voice-call-clock";
import { preferredAudioInputId } from "@/lib/audio-input";

/** The transcript lines the pill keeps. */
const TRANSCRIPT_LINES = 60;

export function RealtimeCallEngine({ bot, localUnavailable = false, priorCall, onNote }: {
  bot: Bot;
  localUnavailable?: boolean;
  priorCall?: Pick<LiveCallData, "startedAt" | "transcript" | "state"> | null;
  /** each note's code, so a refused call can go on with the person's backup voice (D-20261215-007) */
  onNote?: (code: string | undefined) => void;
}) {
  const [call, setCall] = useState<RealtimeVoiceCall | null>(null);
  const [state, setState] = useState<CallState | null>(null);
  const [noteCode, setNoteCode] = useState<string>();
  const [note, setNote] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const voice = voiceSettingsForBot(useVoiceModeSettings(), bot.id).voices.xai ?? "";
  const [notice, setNotice] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<LiveCallTranscriptLine[]>(() => priorCall?.transcript ?? []);
  const [metrics, setMetrics] = useState<LiveCallMetrics>({});
  const [startedAt] = useState(() => priorCall?.startedAt ?? Date.now());
  const callId = useMemo(() => `rt-${startedAt}`, [startedAt]);

  useEffect(() => {
    const engine = new RealtimeVoiceCall({
      url: voiceModeRealtimeUrl(bot.id, readVoiceModeSettings(), bot.threadId),
      deviceId: () => preferredAudioInputId() ?? undefined,
      pushToTalk: () => readCallSettings().input === "push",
    });
    if (priorCall?.state.muted) engine.setMuted(true);
    if (priorCall?.state.phase === "held") engine.hold();
    const offs = [
      engine.on("state", (next) => setState(next)),
      engine.on("note", (text, code) => { setNoteCode(code); setNote(text); onNote?.(code); }),
      engine.on("voiceChange", (status) => setVoiceNotice(status === "applied" ? null : t(`voiceMode.call.voiceChange.${status}`))),
      // the voice went on over another key (one of the person's own is out
      // of credits or rejected): said once in the pill's own line, as the
      // older pipeline's call does; the server names it once, not per call
      onVoiceKeyEvent((event) => setNotice(voiceKeyFallbackNote(event, t))),
      engine.on("firstAudio", (ms) => setMetrics((previous) => ({ ...previous, firstAudioMs: ms }))),
      engine.on("transcript", (line) => setTranscript((previous) => {
        const at = previous.findIndex((entry) => entry.id === line.id && entry.who === line.who);
        const next = at >= 0 ? previous.map((entry, index) => (index === at ? { ...entry, ...line } : entry)) : [...previous, line];
        return next.slice(-TRANSCRIPT_LINES);
      })),
      // the bot hung up (its goodbye said), or the server ended the call
      engine.on("ended", () => endCall(bot.id)),
    ];
    setCall(engine);
    setState(engine.current);
    void engine.start();
    return () => {
      for (const off of offs) off();
      engine.hangUp();
    };
    // one engine per call: the bot and thread it started on
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot.id]);

  useEffect(() => call?.setVoice(voice), [call, voice]);

  const heard = [...transcript].reverse().find((line) => line.who === "you")?.text ?? "";
  const caption = [...transcript].reverse().find((line) => line.who === "bot")?.text ?? "";
  const shownNotice = localUnavailable ? t("voiceProviders.error.unreachable") : voiceNotice ?? notice;
  const data = useMemo<LiveCallData | null>(
    () => call && state
      ? {
        botId: bot.id, threadId: bot.threadId, call, state, startedAt, heard, caption, note, noteCode, notice: shownNotice, transcript, metrics, realtime: true, speech: "xai",
        // a refusal (no realtime voice, a refused key) is said and stays: no retry pretends otherwise
        noteRetry: !call.refused,
        retry: () => { setNote(null); call.retry(); },
      }
      : null,
    [bot.id, bot.threadId, call, state, startedAt, heard, caption, note, noteCode, shownNotice, transcript, metrics],
  );
  useEffect(() => {
    noteVoiceCallRunning({ botId: bot.id, callId, startedAt });
    return () => noteVoiceCallEnded(callId);
  }, [bot.id, callId, startedAt]);
  useEffect(() => {
    if (data) publishLiveCall(data);
  }, [data]);
  useEffect(() => {
    if (!call) return;
    return () => retractLiveCall(call);
  }, [call]);
  return null;
}
