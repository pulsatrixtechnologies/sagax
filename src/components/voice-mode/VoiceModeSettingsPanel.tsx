// The voice bar's settings (the gear): Speed slider, a two-column grid of
// voice cards, Language at the bottom, then an Advanced zone (closed by
// default) for the rest of the call's own settings on this computer
// (hands-free or push to talk, end of turn, "Only my voice", call sounds).
// Voices, speeds and languages come from what the chosen provider announces
// (#5982, M-20261130-015): a missing option is hidden. Stateless and
// hook-free: the bar holds which list is open and what the voices are.
import type { ReactNode } from "react";
import { Check, ChevronDown, ChevronRight, Loader2, Play, Square } from "lucide-react";

import { CALL_PAUSES, type CallSettings } from "@/lib/voice-mode/call-settings";
import { LATENCY_STAGES, type LatencyStage } from "@/lib/voice-mode/latency";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { VoiceOption } from "@/lib/voice-mode/api";
import { shownVoiceName, voiceOptionLabel } from "@/lib/voice-mode/provider-options";
import { languageLabel, speedLabel } from "@/lib/voice-mode/settings";
import { SwitchRow } from "../SettingsPrimitives";
import { BotAvatar } from "../Avatar";
import type { Bot } from "@/state/store";
import { VOICE_MODE_LANGUAGES, VOICE_MODE_MAX_SPEED, VOICE_MODE_MIN_SPEED, VOICE_MODE_SPEEDS, type VoiceModeSettings } from "../../../shared/voice-mode";
import { isCatalogVoiceProvider } from "../../../shared/voice-providers";
import { progressClip } from "@/lib/motion";

export type VoiceModeList = "voice" | "speed" | "language";

/** Where "Only my voice" stands on this computer. */
export type Enrollment = { state: "none" } | { state: "recording"; share: number } | { state: "enrolled" } | { state: "failed" };

export interface VoiceModeSettingsPanelProps {
  settings: VoiceModeSettings;
  voices: VoiceOption[] | null;
  voicesError?: string | null;
  open: VoiceModeList | null;
  /** the voice being previewed, and whether its clip is still loading */
  previewing?: { id: string; loading: boolean } | null;
  onOpen(list: VoiceModeList | null): void;
  onChange(patch: Partial<VoiceModeSettings>): void;
  onPreview(voiceId: string): void;
  /** the live call's settings (absent: the panel shows the voice only) */
  call?: CallSettings;
  enrollment?: Enrollment;
  onCallChange?(patch: Partial<CallSettings>): void;
  onEnroll?(): void;
  onForget?(): void;
  /** the last answer's stages (ms), shown while the call's debug switch
   * (localStorage "omb.voiceCall.debug") is on */
  latency?: Partial<Record<LatencyStage | "total", number>> | null;
  /** "Voice: xAI with your voice key ···Wez8": which key the voice runs on */
  keyLine?: string | null;
  /** Speeds the chosen provider announces; null/empty hides the slider. */
  speeds?: readonly number[] | null;
  /** Languages the chosen provider announces; null/empty hides Language. */
  languages?: readonly { code: string; label: string }[] | null;
  /** The bot on the line: its avatar marks the voice in use. */
  bot?: Bot;
  /** Accent colour for the speed slider fill (bot colour hex). */
  accent?: string;
}

/** An on/off row: the app's standard switch (SettingsPrimitives). */
function Toggle({ label, description, checked, onChange, data }: { label: string; description?: string; checked: boolean; onChange(next: boolean): void; data: string }) {
  return (
    <div className="py-1.5" data-voice-toggle={data}>
      <SwitchRow label={label} description={description} checked={checked} onChange={onChange} className="text-ink-secondary" />
    </div>
  );
}

function CallSection({ call, enrollment, onCallChange, onEnroll, onForget }: Required<Pick<VoiceModeSettingsPanelProps, "call" | "enrollment" | "onCallChange" | "onEnroll" | "onForget">>) {
  const recording = enrollment.state === "recording";
  const mac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent);
  return (
    <div className="pt-0.5" data-voice-call-settings>
      <div className="flex items-center justify-between gap-3 py-1.5">
        <span className="text-[13px] text-ink-secondary">{t("voiceMode.call.input")}</span>
        <div className="flex rounded-lg bg-raised p-0.5 text-[12.5px]" role="radiogroup" aria-label={t("voiceMode.call.input")}>
          {(["auto", "push"] as const).map((input) => (
            <button
              key={input}
              type="button"
              role="radio"
              aria-checked={call.input === input}
              data-voice-input={input}
              onClick={() => onCallChange({ input })}
              className={cn("rounded-md px-2.5 py-1", call.input === input ? "bg-panel text-ink shadow-sm" : "text-ink-secondary hover:text-ink")}
            >
              {input === "auto" ? t("voiceMode.call.handsFree") : t("voiceMode.call.push")}
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 py-1.5">
        <span className="text-[13px] text-ink-secondary">{t("voiceMode.call.pause")}</span>
        <div className="flex rounded-lg bg-raised p-0.5 text-[12.5px]" role="radiogroup" aria-label={t("voiceMode.call.pause")}>
          {CALL_PAUSES.map((pause) => (
            <button
              key={pause}
              type="button"
              role="radio"
              aria-checked={call.pause === pause}
              data-voice-pause={pause}
              onClick={() => onCallChange({ pause })}
              className={cn("rounded-md px-2.5 py-1", call.pause === pause ? "bg-panel text-ink shadow-sm" : "text-ink-secondary hover:text-ink")}
            >
              {t(`voiceMode.call.pause.${pause}`)}
            </button>
          ))}
        </div>
      </div>
      <p className="pb-1 text-[11.5px] leading-snug text-ink-tertiary">{t("voiceMode.call.pauseHelp")}</p>
      <Toggle label={t("voiceMode.call.onlyMyVoice")} description={t("voiceMode.call.onlyMyVoiceHelp")} checked={call.onlyMyVoice && enrollment.state === "enrolled"} data="only-my-voice" onChange={(onlyMyVoice) => {
        if (onlyMyVoice && enrollment.state !== "enrolled") onEnroll();
        else onCallChange({ onlyMyVoice });
      }} />
      <div className="flex flex-wrap items-center gap-2 pb-1.5" data-voice-enrollment={enrollment.state}>
        {recording ? (
          <div className="flex w-full flex-col gap-1">
            <span className="text-[12.5px] text-ink">{t("voiceMode.call.enrolling", { percent: Math.round(enrollment.share * 100) })}</span>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-raised">
              <div className="h-full w-full rounded-full bg-accent transition-[clip-path] duration-base ease-out-quint motion-reduce:transition-none" style={{ clipPath: progressClip(enrollment.share * 100) }} />
            </div>
          </div>
        ) : (
          <>
            {enrollment.state === "enrolled" && <span className="text-[12.5px] text-ink">{t("voiceMode.call.enrolled")}</span>}
            {enrollment.state === "failed" && <span className="text-[12.5px] text-warning">{t("voiceMode.call.enrollFailed")}</span>}
            <button type="button" data-voice-enroll onClick={onEnroll} className="rounded-lg bg-raised px-2.5 py-1 text-[12.5px] text-ink hover:brightness-110">
              {enrollment.state === "enrolled" ? t("voiceMode.call.enrollAgain") : t("voiceMode.call.enroll")}
            </button>
            {enrollment.state === "enrolled" && (
              <button type="button" data-voice-forget onClick={onForget} className="rounded-lg px-2.5 py-1 text-[12.5px] text-ink-secondary hover:bg-raised hover:text-ink">
                {t("voiceMode.call.forget")}
              </button>
            )}
          </>
        )}
      </div>
      <Toggle label={t("voiceMode.call.earcons")} checked={call.earcons} data="earcons" onChange={(earcons) => onCallChange({ earcons })} />
      <Toggle label={t("voiceMode.call.thinkingCue")} checked={call.thinkingCue} data="thinking-cue" onChange={(thinkingCue) => onCallChange({ thinkingCue })} />
      {mac && <p className="pb-1 text-[11.5px] leading-snug text-ink-tertiary">{t("voiceMode.call.voiceIsolation")}</p>}
      <Toggle label={t("voiceMode.call.streamingVoice")} description={t("voiceMode.call.streamingVoiceHelp")} checked={call.streamingVoice} data="streaming-voice" onChange={(streamingVoice) => onCallChange({ streamingVoice })} />
      <Toggle label={t("voiceMode.call.fasterEndOfTurn")} description={t("voiceMode.call.fasterEndOfTurnHelp")} checked={call.fasterEndOfTurn} data="faster-end-of-turn" onChange={(fasterEndOfTurn) => onCallChange({ fasterEndOfTurn })} />
      <Toggle label={t("voiceMode.call.fullDuplex")} description={t("voiceMode.call.fullDuplexHelp")} checked={call.fullDuplex} data="full-duplex" onChange={(fullDuplex) => onCallChange({ fullDuplex })} />
    </div>
  );
}

function LatencyLine({ latency }: { latency: NonNullable<VoiceModeSettingsPanelProps["latency"]> }) {
  const stages = LATENCY_STAGES.filter((stage) => latency[stage] !== undefined);
  return (
    <div className="mt-1 border-t border-hairline/50 pt-1.5" data-voice-latency={latency.total ?? ""}>
      <div className="text-[12px] text-ink-secondary">{t("voiceMode.call.latency", { total: latency.total ?? "?" })}</div>
      <code className="block break-words pb-1 text-[11px] leading-snug text-ink-tertiary">
        {stages.map((stage) => `${stage} ${latency[stage]}`).join(" \u00b7 ")}
      </code>
    </div>
  );
}

function Advanced({ open, onToggle, children }: { open: boolean; onToggle(): void; children: ReactNode }) {
  const id = "voice-call-advanced";
  return (
    <div className="mt-1 border-t border-hairline/50 pt-1" data-voice-advanced={open ? "open" : "closed"}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        data-voice-advanced-toggle
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-3 rounded-lg py-1.5 text-left text-[13px] text-ink-secondary hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span>{t("voiceMode.call.advanced")}</span>
        <ChevronRight size={14} className={cn("shrink-0 transition-transform duration-moderate ease-out-quint motion-reduce:transition-none", open && "rotate-90")} />
      </button>
      <div
        id={id}
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-moderate ease-out-quint motion-reduce:transition-none",
          open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
        data-voice-advanced-body
        {...(open ? {} : { inert: true, "aria-hidden": true })}
      >
        <div className="min-h-0 overflow-hidden">{children}</div>
      </div>
    </div>
  );
}

/** Two-word description under a voice name; falls back to a short id hint. */
function voiceBlurb(voice: VoiceOption): string {
  const raw = (voice.description ?? "").trim();
  if (!raw) return "";
  const words = raw.split(/\s+/).filter(Boolean);
  if (words.length <= 2) return words.join(" ");
  return `${words[0]} ${words[1]}`;
}

export function VoiceModeSettingsPanel(props: VoiceModeSettingsPanelProps) {
  const {
    settings, voices, voicesError, open, previewing, onOpen, onChange, onPreview,
    call, enrollment, onCallChange, onEnroll, onForget, bot, accent,
  } = props;
  const speeds = props.speeds === undefined ? VOICE_MODE_SPEEDS : props.speeds;
  const languages = props.languages === undefined ? VOICE_MODE_LANGUAGES : props.languages;
  const showSpeed = Boolean(speeds && speeds.length > 0);
  const showLanguage = Boolean(languages && languages.length > 0);
  const minSpeed = showSpeed ? Math.min(...speeds!) : VOICE_MODE_MIN_SPEED;
  const maxSpeed = showSpeed ? Math.max(...speeds!) : VOICE_MODE_MAX_SPEED;
  const accentColor = accent || "var(--color-accent)";
  const speedSpan = maxSpeed - minSpeed;
  const speedFill = speedSpan > 0 ? ((settings.speed - minSpeed) / speedSpan) * 100 : 0;
  const unsetSelected = settings.voice === "";

  return (
    <div className="flex flex-col px-1 pb-2" data-voice-settings>
      {showSpeed && (
        <div className="flex items-center gap-3 py-2" data-voice-speed-row>
          <span className="shrink-0 text-[13px] text-ink-secondary">{t("voiceMode.speed")}</span>
          <div className="relative h-2.5 min-w-0 flex-1" data-voice-speed-track="" style={{ color: accentColor }}>
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 rounded-full bg-raised"
              style={{
                backgroundImage: `linear-gradient(to right, ${accentColor} 0%, ${accentColor} ${speedFill}%, transparent ${speedFill}%)`,
              }}
            />
            <input
              type="range"
              min={minSpeed}
              max={maxSpeed}
              step={0.05}
              value={settings.speed}
              aria-label={t("voiceMode.speed")}
              data-voice-speed-slider=""
              data-voice-list="speed"
              onChange={(event) => onChange({ speed: Number(event.target.value) })}
              className="absolute inset-0 h-full w-full cursor-pointer appearance-none bg-transparent [&::-webkit-slider-runnable-track]:h-2.5 [&::-webkit-slider-runnable-track]:appearance-none [&::-webkit-slider-runnable-track]:bg-transparent [&::-webkit-slider-thumb]:relative [&::-webkit-slider-thumb]:-mt-[3px] [&::-webkit-slider-thumb]:size-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-current [&::-webkit-slider-thumb]:shadow-sm [&::-moz-range-track]:h-2.5 [&::-moz-range-track]:bg-transparent [&::-moz-range-track]:border-0 [&::-moz-range-thumb]:size-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-current"
            />
          </div>
          <span className="w-10 shrink-0 text-right text-[13px] tabular-nums text-ink" data-voice-speed-value="">
            {speedLabel(settings.speed)}
          </span>
        </div>
      )}

      <div className="relative" data-voice-cards-wrap>
        {voices === null && !voicesError && (
          <div className="flex items-center gap-2 px-1 py-3 text-[12.5px] text-ink-tertiary">
            <Loader2 size={13} className="animate-spin" /> {t("voiceMode.loadingVoices")}
          </div>
        )}
        {voicesError && <div className="px-1 py-2 text-[12.5px] text-danger">{voicesError}</div>}
        {voices && (
          <ul
            role="listbox"
            aria-label={t("voiceMode.voice")}
            data-voice-list="voice"
            className="grid max-h-56 grid-cols-2 gap-2 overflow-y-auto py-1"
          >
            <li
              role="option"
              aria-selected={unsetSelected}
              data-value=""
              data-voice-card=""
              className={cn(
                "relative flex min-h-[72px] flex-col justify-end rounded-xl border px-2.5 pb-2.5 pt-6 text-left transition-colors",
                unsetSelected ? "border-accent/50 bg-accent/10" : "border-hairline/60 bg-raised/40 hover:bg-raised",
              )}
            >
              {unsetSelected && bot && (
                <span className="absolute left-2 top-2" data-voice-card-avatar="">
                  <BotAvatar bot={bot} size={18} animated={false} forward={false} trackPointer={false} />
                </span>
              )}
              {unsetSelected && !bot && (
                <span className="absolute left-2 top-2 flex size-[18px] items-center justify-center rounded-full bg-accent text-accent-ink" aria-hidden>
                  <Check size={10} strokeWidth={3} />
                </span>
              )}
              <button
                type="button"
                onClick={() => { onChange({ voice: "" }); onOpen(null); }}
                className="flex min-w-0 flex-col items-start text-left"
              >
                <span className="truncate text-[13px] font-medium text-ink">{t(isCatalogVoiceProvider(settings.tts) || voices.some((voice) => voice.id === "") ? "voiceProviders.localDefault" : "voiceMode.notSet")}</span>
                {unsetSelected && <span className="sr-only">{t("voiceMode.selected")}</span>}
              </button>
            </li>
            {voices.filter((voice) => voice.id).map((voice) => {
              const selected = settings.voice === voice.id;
              const playing = previewing?.id === voice.id;
              const blurb = voiceBlurb(voice);
              return (
                <li
                  key={voice.id}
                  role="option"
                  aria-selected={selected}
                  data-value={voice.id}
                  data-voice-card={voice.id}
                  className={cn(
                    "relative flex min-h-[72px] flex-col justify-end rounded-xl border px-2.5 pb-2.5 pt-6 text-left transition-colors",
                    selected ? "border-accent/50 bg-accent/10" : "border-hairline/60 bg-raised/40 hover:bg-raised",
                  )}
                >
                  {selected && bot && (
                    <span className="absolute left-2 top-2" data-voice-card-avatar="">
                      <BotAvatar bot={bot} size={18} animated={false} forward={false} trackPointer={false} />
                    </span>
                  )}
                  {selected && !bot && (
                    <span className="absolute left-2 top-2 flex size-[18px] items-center justify-center rounded-full bg-accent text-accent-ink" aria-hidden>
                      <Check size={10} strokeWidth={3} />
                    </span>
                  )}
                  <button
                    type="button"
                    data-preview={voice.id}
                    aria-label={t("voiceMode.preview", { voice: shownVoiceName(voice.label, { provider: settings.tts, own: voice.own }) })}
                    onClick={() => onPreview(voice.id)}
                    className="absolute right-1.5 top-1.5 flex size-6 items-center justify-center rounded-full bg-panel text-ink-secondary shadow-sm hover:text-ink"
                  >
                    {playing ? (previewing?.loading ? <Loader2 size={11} className="animate-spin" /> : <Square size={10} />) : <Play size={11} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => { onChange({ voice: voice.id }); onOpen(null); }}
                    className="flex min-w-0 flex-col items-start text-left"
                  >
                    <span className="truncate text-[13px] font-medium text-ink">{voiceOptionLabel(voice, settings.tts)}</span>
                    {blurb ? <span className="mt-0.5 line-clamp-1 text-[11.5px] text-ink-tertiary">{blurb}</span> : null}
                    {selected && <span className="sr-only">{t("voiceMode.selected")}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {showLanguage && (
        <div className="mt-1 flex items-center justify-between gap-3 border-t border-hairline/50 pt-2" data-voice-language-row>
          <span className="text-[13px] text-ink-secondary">{t("voiceMode.language")}</span>
          <div className="relative">
            <button
              type="button"
              data-voice-list="language"
              aria-haspopup="listbox"
              aria-expanded={open === "language"}
              onClick={() => onOpen(open === "language" ? null : "language")}
              className="flex min-w-[9rem] items-center justify-between gap-2 rounded-lg bg-raised px-3 py-1.5 text-[13px] text-ink hover:brightness-110"
            >
              <span className="truncate">{settings.language === "auto" ? t("voiceMode.autoDetect") : languageLabel(settings.language)}</span>
              <ChevronDown size={14} className={cn("shrink-0 transition-transform", open === "language" && "rotate-180")} />
            </button>
            {open === "language" && (
              <ul role="listbox" aria-label={t("voiceMode.language")} className="absolute bottom-full right-0 z-10 mb-1 max-h-48 w-[14rem] overflow-y-auto rounded-lg border border-hairline/60 bg-panel p-1 shadow-lg">
                {languages!.map((language) => (
                  <li key={language.code} role="option" aria-selected={settings.language === language.code} data-value={language.code}>
                    <button
                      type="button"
                      onClick={() => { onChange({ language: language.code }); onOpen(null); }}
                      className={cn("flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-ink hover:bg-raised", settings.language === language.code && "bg-raised/60")}
                    >
                      <span className="truncate">{language.code === "auto" ? t("voiceMode.autoDetect") : language.label}</span>
                      {settings.language === language.code && <Check size={14} className="shrink-0 text-accent" aria-label={t("voiceMode.selected")} />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {call && enrollment && onCallChange && onEnroll && onForget ? (
        <Advanced open={call.advancedOpen} onToggle={() => onCallChange({ advancedOpen: !call.advancedOpen })}>
          <CallSection call={call} enrollment={enrollment} onCallChange={onCallChange} onEnroll={onEnroll} onForget={onForget} />
          {props.latency && <LatencyLine latency={props.latency} />}
        </Advanced>
      ) : (
        props.latency && <LatencyLine latency={props.latency} />
      )}
      {props.keyLine && <p className="px-2 pt-1.5 text-[11.5px] text-ink-tertiary" data-voice-key-line>{props.keyLine}</p>}
    </div>
  );
}
