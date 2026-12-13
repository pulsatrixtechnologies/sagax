// The call pill's row: mascot, dot waveform, then the round controls.
// Push-to-talk stays in front of Settings when that input is on. Hold,
// alerts, enrollment and voice preview stay in the Settings card.
import type { ReactNode, RefObject } from "react";
import { Hand, MessageSquareMore, Mic, MicOff, Phone, Settings } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { CallState } from "@/lib/voice-mode/call-machine";
import type { CallControls } from "@/lib/voice-mode/live-call-store";
import { setCallBarFolded } from "@/lib/voice-mode/call-bar-fold";
import type { BotAvatarProps } from "../Avatar";
import { BotAvatar } from "../Avatar";
import { CallWaveDots } from "./CallWaveDots";

// Compact spacing leaves room for the waveform beside all five controls.
const CONTROL_SIZE = "size-11 @max-[352px]/callpill:size-10";
const ROUND = `${CONTROL_SIZE} flex shrink-0 items-center justify-center rounded-full bg-raised text-ink-secondary transition-colors duration-micro ease-out-quint hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent motion-reduce:transition-none`;

const ICON = 18;

type PanelName = "settings" | "transcript";

export function CallBarRow({
  bot,
  state,
  call,
  accent,
  time,
  status,
  push,
  muted,
  held,
  expanded,
  settingsOpen,
  transcriptOpen,
  gear,
  bubble,
  cardId,
  toggle,
  onEnd,
  dotLevels,
  onReduce,
  inline,
  writeLabel,
}: {
  bot: BotAvatarProps["bot"] & { name: string };
  onReduce?: () => void;
  inline?: ReactNode;
  writeLabel?: string;
  state: CallState;
  call: Pick<CallControls, "interrupt" | "setMuted" | "pushToTalk" | "analysers">;
  accent: string;
  time: string;
  status: string;
  push: boolean;
  muted: boolean;
  held: boolean;
  expanded: boolean;
  settingsOpen: boolean;
  transcriptOpen: boolean;
  gear: RefObject<HTMLButtonElement | null>;
  bubble: RefObject<HTMLButtonElement | null>;
  cardId: string;
  toggle: (next: PanelName) => void;
  onEnd: () => void;
  dotLevels?: readonly number[];
}) {
  const quiet = state.phase === "held" || state.phase === "connecting";
  return (
    <div
      className={cn(
        "flex h-[68px] items-center gap-2 overflow-hidden rounded-t-[34px] border border-hairline bg-elevated px-3 @max-[352px]/callpill:gap-1 @max-[352px]/callpill:px-2 shadow-[0_8px_28px_rgba(0,0,0,0.28)] transition-[border-radius] duration-moderate ease-out-quint motion-reduce:transition-none",
        expanded ? "rounded-b-none border-b-0" : "rounded-b-[34px]",
      )}
      data-voice-pill-row
    >
      <button
        type="button"
        onClick={state.botAudible ? () => call.interrupt() : onReduce ?? (() => setCallBarFolded(true))}
        className="shrink-0 rounded-[14px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        aria-label={t(state.botAudible ? "call.visual.interrupt" : "call.visual.reduce", { name: bot.name })}
        title={`${bot.name} · ${time} · ${status}`}
        data-voice-avatar
      >
        <BotAvatar
          bot={bot}
          size={48}
          state={state.phase === "listening" || state.phase === "hearing" ? "listening" : state.phase === "speaking" ? "sending" : state.phase === "thinking" || state.phase === "interrupted" ? "thinking" : "working"}
        />
      </button>
      {inline}
      <CallWaveDots analysers={call.analysers} quiet={quiet} muted={muted} color={accent} levels={dotLevels} />
      <div className="ml-auto flex shrink-0 items-center gap-2 @max-[352px]/callpill:gap-1" data-voice-controls>
        {push && (
          <button
            type="button"
            aria-label={t("voiceMode.pushToTalk")}
            title={t("voiceMode.pushHint")}
            data-voice-ptt
            disabled={muted || held}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              call.pushToTalk(true);
            }}
            onPointerUp={() => call.pushToTalk(false)}
            onPointerCancel={() => call.pushToTalk(false)}
            className={cn(ROUND, "disabled:opacity-40", state.phase === "hearing" && "bg-accent text-accent-ink")}
          >
            <Hand size={ICON} />
          </button>
        )}
        <button
          ref={gear}
          type="button"
          aria-label={t("call.live.settings")}
          title={t("voiceMode.settings")}
          aria-expanded={settingsOpen}
          aria-controls={settingsOpen ? cardId : undefined}
          data-voice-gear
          onClick={() => toggle("settings")}
          className={cn(ROUND, settingsOpen && "text-ink ring-2 ring-ink/40")}
        >
          <Settings size={ICON} />
        </button>
        <button
          ref={bubble}
          type="button"
          aria-label={writeLabel ?? (transcriptOpen ? t("voiceMode.hideTranscript") : t("voiceMode.transcriptButton"))}
          title={writeLabel ?? (transcriptOpen ? t("voiceMode.hideTranscript") : t("voiceMode.showTranscript"))}
          aria-expanded={transcriptOpen}
          aria-controls={transcriptOpen ? cardId : undefined}
          data-voice-transcript-toggle
          onClick={() => toggle("transcript")}
          className={cn(ROUND, transcriptOpen && "bg-ink text-panel hover:text-panel")}
        >
          <MessageSquareMore size={ICON} />
        </button>
        <button
          type="button"
          aria-label={muted ? t("voiceMode.unmute") : t("voiceMode.mute")}
          title={muted ? t("voiceMode.unmute") : t("voiceMode.mute")}
          aria-pressed={muted}
          data-voice-mute
          onClick={() => call.setMuted(!muted)}
          className={cn(ROUND, muted && "text-danger hover:text-danger")}
        >
          {muted ? <MicOff size={ICON} /> : <Mic size={ICON} />}
        </button>
        <button
          type="button"
          aria-label={t("voiceMode.end")}
          title={t("voiceMode.end")}
          data-voice-end
          onClick={onEnd}
          className={cn(CONTROL_SIZE, "flex shrink-0 items-center justify-center rounded-full bg-call-hangup transition-colors duration-micro ease-out-quint hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent motion-reduce:transition-none")}
        >
          <Phone size={ICON} strokeWidth={2.25} className="rotate-[135deg]" />
        </button>
      </div>
    </div>
  );
}
