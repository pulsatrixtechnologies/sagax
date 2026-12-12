// The voice bar's settings (the gear): Speed as visible stops, a two-column
// grid of voice cards, Language at the bottom, then an Advanced zone (closed
// by default) for the rest of the call's own settings on this computer
// (hands-free or push to talk, end of turn, "Only my voice", call sounds).
// Voices, speeds and languages come from what the chosen provider announces
// (#5982, M-20261130-015): a missing option is hidden. Known voices show a
// two-word trait from the locale catalogs; ElevenLabs keeps its own
// description. The old "Not set" card is the provider's default voice, marked.
// Stateless and hook-free: the bar holds which list is open and what the voices are.
import { type ReactNode } from "react";
import { Check, ChevronDown, ChevronRight, Loader2, Play, Square } from "lucide-react";

import { CALL_PAUSES, type CallSettings } from "@/lib/voice-mode/call-settings";
import { LATENCY_STAGES, type LatencyStage } from "@/lib/voice-mode/latency";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { VoiceOption } from "@/lib/voice-mode/api";
import { shownVoiceName } from "@/lib/voice-mode/provider-options";
import { languageLabel, speedLabel } from "@/lib/voice-mode/settings";
import { providerDefaultVoiceId, voiceCardStep, voiceTraitText } from "@/lib/voice-mode/voice-traits";
import { SwitchRow } from "../SettingsPrimitives";
import { BotAvatar } from "../Avatar";
import type { Bot } from "@/state/store";
import { VOICE_MODE_LANGUAGES, VOICE_MODE_SPEEDS, type VoiceModeSettings } from "../../../shared/voice-mode";
import { progressClip } from "@/lib/motion";
import { SpeedStopSlider } from "./SpeedStopSlider";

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

/** The provider's own description, when this voice has no catalog trait. */
function providerDescription(voice: VoiceOption): string {
  return (voice.description ?? "").trim();
}

/** A card's own preview handler, a plain function so it keeps its voice id. */
function cardPreview(onPreview: (voiceId: string) => void, id: string) {
  return () => onPreview(id);
}

/** A card's own pick handler, a plain function so it keeps its voice id. */
function cardPicker(handlers: { onChange(patch: Partial<VoiceModeSettings>): void; onOpen(list: VoiceModeList | null): void }, id: string) {
  return () => { handlers.onChange({ voice: id }); handlers.onOpen(null); };
}

/** One voice card. Its voice id arrives as a prop: the React Compiler
 * memoizes this file's closures, and an inline handler that reads the loop's
 * voice then reads the last voice of the list for every card. The pick and
 * preview handlers are plain functions for the same reason. */
function VoiceCard({
  voice, selected, markedDefault, name, trait, playing, loading, onPreview, onPick, children,
}: {
  voice: string;
  selected: boolean;
  markedDefault: boolean;
  name: string;
  trait: string;
  playing: boolean;
  loading: boolean;
  onPreview(): void;
  onPick(): void;
  children?: ReactNode;
}) {
  return (
    <li
      role="option"
      aria-selected={selected}
      data-value={voice}
      data-voice-card={voice}
      className={cn(
        "relative flex min-h-[72px] flex-col justify-end rounded-xl border px-2.5 pb-2.5 pt-6 text-left transition-colors duration-micro ease-standard motion-reduce:transition-none",
        selected ? "border-accent/50 bg-accent/10" : "border-hairline/60 bg-raised/40 hover:bg-raised",
      )}
    >
      {children}
      <button
        type="button"
        data-preview={voice}
        aria-label={t("voiceMode.preview", { voice: name })}
        onClick={onPreview}
        className={cn(
          "absolute right-1.5 top-1.5 flex size-6 items-center justify-center rounded-full text-ink-secondary shadow-sm hover:text-ink",
          playing ? "bg-accent text-accent-ink" : "bg-panel",
        )}
      >
        {playing ? (loading ? <Loader2 size={11} className="animate-spin motion-reduce:animate-none" /> : <Square size={10} />) : <Play size={11} />}
      </button>
      <button
        type="button"
        tabIndex={selected ? 0 : -1}
        onClick={onPick}
        className="flex min-w-0 flex-col items-start text-left"
      >
        {markedDefault && (
          <span className={cn("absolute top-2 text-[10.5px] text-ink-tertiary", selected ? "left-8" : "left-2.5")} data-voice-default="">
            {t("voiceProviders.localDefault")}
          </span>
        )}
        <span className="truncate text-[13px] font-medium text-ink">{name}</span>
        {trait ? <span className="mt-0.5 line-clamp-1 text-[11.5px] text-ink-tertiary" data-voice-trait="">{trait}</span> : null}
        {selected && <span className="sr-only">{t("voiceMode.selected")}</span>}
      </button>
    </li>
  );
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
  const accentColor = accent || "var(--color-accent)";
  // A local speech server that publishes no voice lists one card with the
  // empty id: the server's default. Picking it stores "" and the panel keeps
  // that card selected.
  const listed = voices?.filter((voice) => voice.id) ?? [];
  const unnamed = Boolean(voices?.some((voice) => !voice.id));
  const defaultId = providerDefaultVoiceId(settings.tts, listed);
  // With only the empty card there is nothing to mark beside it.
  const markedDefaultId = listed.length ? defaultId : undefined;
  const defaultCardId = unnamed ? "" : markedDefaultId ?? "";
  // The card the arrow keys move to, unnamed card included.
  const cardIds = [defaultCardId, ...listed.map((voice) => voice.id)];
  const chosen = settings.voice === "" ? defaultCardId : settings.voice;
  // The cards on screen: the unnamed default card of a local server, else the
  // voices with an id.
  const cards = voices === null ? [] : unnamed ? voices : listed;

  return (
    <div className="flex flex-col px-1 pb-2" data-voice-settings>
      {showSpeed && (
        <div className="flex items-center gap-3 py-2" data-voice-speed-row>
          <span className="shrink-0 text-[13px] text-ink-secondary">{t("voiceMode.speed")}</span>
          <SpeedStopSlider
            speeds={speeds!}
            value={settings.speed}
            label={t("voiceMode.speed")}
            valueText={speedLabel(settings.speed)}
            accent={accentColor}
            onChange={(speed) => onChange({ speed })}
          />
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
            onKeyDown={(event) => {
              const target = event.target as { closest?: (selector: string) => { getAttribute(name: string): string | null } | null };
              const card = target.closest?.("[data-voice-card]");
              if (!card) return;
              const next = voiceCardStep(cardIds, card.getAttribute("data-voice-card") ?? "", event.key);
              if (next === undefined || next === card.getAttribute("data-voice-card")) return;
              event.preventDefault();
              onChange({ voice: defaultCardId === next && unnamed ? "" : next });
              onOpen(null);
              const list = event.currentTarget as { querySelector?: (selector: string) => { focus?: () => void } | null };
              const escapeId = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(next) : next;
              queueMicrotask(() => list.querySelector?.(`[data-voice-card="${escapeId}"] button:not([data-preview])`)?.focus?.());
            }}
          >
            {cards.map((voice) => {
              const selected = chosen === voice.id;
              const markedDefault = voice.id !== "" && voice.id === markedDefaultId;
              const playing = previewing?.id === voice.id;
              const voiceName = shownVoiceName(voice.label, { provider: settings.tts, own: voice.own });
              const trait = voice.id ? voiceTraitText(settings.tts, voice.id) || providerDescription(voice) : "";
              return (
                <VoiceCard
                  key={voice.id || "default"}
                  voice={voice.id}
                  selected={selected}
                  markedDefault={markedDefault}
                  name={voiceName}
                  trait={trait}
                  playing={playing}
                  loading={Boolean(previewing?.loading)}
                  onPreview={cardPreview(onPreview, voice.id)}
                  onPick={cardPicker({ onChange, onOpen }, voice.id)}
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
                </VoiceCard>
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
