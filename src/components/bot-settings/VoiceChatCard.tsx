// Activity > Voice chat (reference design, #2125): two rows with a pill
// select on the right. Voice is the person's own pick for this bot (the same
// one Settings > Voice & alerts writes, useVoicePicker); Speed and Language
// are the bot's own fields (voiceSpeed, voiceLanguage), synced by the server
// and applied to the bot's speech. Notifications stay in Settings > Voice & alerts.
import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Play } from "lucide-react";
import type { Bot } from "@/state/store";
import { BotAvatar } from "../Avatar";
import { AnchoredPopover, useAnchoredDismissRoot } from "../AnchoredPopover";
import { PANEL_CARD, PANEL_LABEL } from "@/lib/grouped-card";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { providerCallOptions } from "@/lib/voice-mode/provider-options";
import { SpeedStopSlider } from "../voice-mode/SpeedStopSlider";
import { testVoice } from "@/lib/voice-mode/api";
import { readableError } from "@/lib/plain-error";
import { speedLabel, writeVoiceForBot } from "@/lib/voice-mode/settings";
import { VOICE_MODE_LANGUAGES } from "../../../shared/voice-mode";
import { PillSelect, type PillOption } from "../SettingsPrimitives";
import { useVoicePicker } from "../settings/VoiceProviderSettings";

type VoiceChatPatch = Partial<Pick<Bot, "callHistoryMessages" | "voiceSpeed" | "voiceLanguage">>;

export function voiceLanguageOptions(): Array<PillOption<string>> {
  return VOICE_MODE_LANGUAGES.map((language) => ({
    value: language.code,
    label: language.code === "auto" ? t("voiceMode.autoDetect") : language.label,
  }));
}

// A row's label is never cut before its control (#4194): the label keeps its
// whole word and the select gives way, its text ending with an ellipsis (the
// whole value stays in its tooltip). Every box between the row and the pill's
// text may shrink, so the rule holds in every language and at the panel's
// narrowest width, for the two rows.
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} data-voice-chat-row="" className={cn("flex items-center justify-between gap-3 px-3 py-1.5")}>
      <span data-voice-chat-label="" className="shrink-0 whitespace-nowrap text-[14px] leading-5 text-ink">{label}</span>
      <span className="flex min-w-0 flex-1 items-center justify-end">{children}</span>
    </div>
  );
}

/** The voice of the bot, as the reference: the closed control names the voice and its speed; it opens a panel
 * with the speed on a row of steps and every voice as a card (its name, two words about it, a play button). */
function VoiceChoice({ bot, voices, selected, fallbackLabel, speed, speeds, disabled, onVoice, onSpeed, onPreview }: {
  bot: Bot;
  voices: { id: string; label: string; blurb: string }[];
  selected: string;
  fallbackLabel: string;
  speed: number;
  speeds: readonly number[] | null;
  disabled: boolean;
  onVoice: (voice: string) => void;
  onSpeed?: (speed: number) => void;
  onPreview: (voice: string, signal: AbortSignal) => Promise<Blob>;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLElement>(null);
  const popupId = useId();
  const dismissRoot = useAnchoredDismissRoot(wrap, popover);
  usePopoverDismiss(open, dismissRoot, () => {
    setOpen(false);
    trigger.current?.focus();
  });
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState("");
  const playback = useRef<{ abort: AbortController; audio?: HTMLAudioElement } | null>(null);
  const stopPlayback = () => {
    const current = playback.current;
    current?.abort.abort();
    if (current?.audio) {
      current.audio.onended = null;
      current.audio.pause();
      URL.revokeObjectURL(current.audio.src);
    }
    playback.current = null;
  };
  useEffect(() => stopPlayback, []);
  const play = async (voice: string) => {
    stopPlayback();
    const request = { abort: new AbortController(), audio: undefined as HTMLAudioElement | undefined };
    playback.current = request;
    setError("");
    setTesting(true);
    try {
      const clip = await onPreview(voice, request.abort.signal);
      if (request.abort.signal.aborted) return;
      const audio = new Audio(URL.createObjectURL(clip));
      request.audio = audio;
      audio.onended = () => { if (playback.current === request) stopPlayback(); };
      await audio.play();
    } catch (cause) {
      if (!request.abort.signal.aborted) {
        setError(t("voiceProviders.testFailed", { error: readableError(cause) }));
        stopPlayback();
      }
    } finally {
      if (playback.current === request || playback.current === null) setTesting(false);
    }
  };
  useEffect(() => {
    if (!open) return;
    const panel = popover.current;
    const first = panel?.querySelector<HTMLButtonElement>('[aria-pressed="true"]:enabled')
      ?? panel?.querySelector<HTMLButtonElement>("button:enabled");
    first?.focus();
  }, [open]);
  const current = voices.find((voice) => voice.id === selected);
  return (
    <div ref={wrap} data-voice-chat="voice" className="relative inline-flex min-w-0"
      onBlur={(event) => { if (!dismissRoot.current?.contains(event.relatedTarget)) setOpen(false); }}>
      <button ref={trigger} type="button" data-pill-select="" disabled={disabled} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? popupId : undefined} aria-label={t("voiceMode.voice")} onClick={() => setOpen((value) => !value)}
        className="inline-flex h-7 min-w-0 max-w-full items-center gap-1 rounded-lg border border-border px-2 text-[13px] leading-[18px] text-ink transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-50 motion-reduce:transition-none">
        <span className="min-w-0 truncate">{current?.label || fallbackLabel}</span>
        {!!speeds?.length && <span className="shrink-0 tabular-nums text-ink-secondary">{speedLabel(speed)}</span>}
        <ChevronDown size={13} aria-hidden="true" className="shrink-0 text-ink-secondary" />
      </button>
      {open && (
        <AnchoredPopover anchorRef={trigger} popoverRef={popover} align="end" gap={6} maxHeight={380}
          role="dialog" id={popupId} aria-label={t("voiceMode.voice")} data-voice-choice-panel=""
          className="flex w-[300px] max-w-[calc(100vw-32px)] flex-col gap-3 overflow-y-auto rounded-2xl border border-border bg-panel p-3 shadow-[0_12px_32px_rgb(0_0_0/0.35)] transition-[opacity,scale] duration-fast ease-out-quint starting:scale-[0.97] starting:opacity-0 motion-reduce:transition-none">
          {!!speeds?.length && (
            <div className="flex shrink-0 items-start gap-2" data-voice-choice-speed="">
              <span className="shrink-0 text-[14px] leading-7 text-ink">{t("voiceMode.speed")}</span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <SpeedStopSlider
                  speeds={speeds}
                  value={speed}
                  label={t("voiceMode.speed")}
                  valueText={speedLabel(speed)}
                  accent="var(--color-accent)"
                  onChange={onSpeed}
                />
                <div aria-hidden className="flex justify-between text-[12px] leading-4 tabular-nums text-ink-secondary">
                  <span>{speedLabel(speeds[0]!)}</span>
                  <span>{speedLabel(speeds[speeds.length - 1]!)}</span>
                </div>
              </div>
              <span className="w-11 shrink-0 text-right text-[14px] leading-7 tabular-nums text-ink">{speedLabel(speed)}</span>
            </div>
          )}
          <ul aria-label={t("voiceMode.voice")} className="m-0 grid list-none grid-cols-2 gap-2 p-0">
            {voices.map((voice) => {
              const on = voice.id === selected;
              return (
                <li key={voice.id || "default"} data-voice-card={voice.id}
                  className={cn("relative flex min-h-[72px] flex-col justify-end rounded-xl border px-2.5 pb-2.5 pt-7 text-left transition-colors motion-reduce:transition-none", on ? "border-accent/50 bg-accent/10" : "border-hairline/60 bg-raised/40 hover:bg-raised")}>
                  {on && <span className="absolute left-2 top-2" data-voice-card-avatar=""><BotAvatar bot={bot} size={18} animated={false} forward={false} trackPointer={false} /></span>}
                  <button type="button" aria-label={`${t("voiceProviders.test")} · ${voice.label}`} disabled={testing} onClick={() => void play(voice.id)}
                    className="absolute right-1.5 top-1.5 z-10 grid size-6 place-items-center rounded-full bg-panel text-ink-secondary shadow-sm focus-visible:ring-2 focus-visible:ring-focus"><Play size={11} aria-hidden="true" /></button>
                  <button type="button" aria-pressed={on} onClick={() => onVoice(voice.id)} className="flex min-w-0 flex-col items-start text-left focus-visible:outline-none focus-visible:[&>span:last-child]:ring-2 focus-visible:[&>span:last-child]:ring-focus">
                    <span className="max-w-full whitespace-normal [overflow-wrap:anywhere] text-[14px] leading-5 text-ink" title={voice.label}>{voice.label}</span>
                    {voice.blurb && <span className="max-w-full truncate text-[12px] leading-4 text-ink-secondary" title={voice.blurb}>{voice.blurb}</span>}
                    <span aria-hidden="true" className="absolute inset-0 rounded-xl" />
                  </button>
                </li>
              );
            })}
          </ul>
          {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        </AnchoredPopover>
      )}
    </div>
  );
}

export function VoiceChatCard({ bot, onPatch, readOnly = false }: { bot: Bot; onPatch: (patch: VoiceChatPatch) => void; readOnly?: boolean }) {
  const { speaking, selectedVoice, voiceOptions, voices: listed, offeredTts, view } = useVoicePicker(bot.id, bot.voice);
  const voices = voiceOptions.map(({ value, label }) => {
    const entry = listed?.find((candidate) => candidate.id === value);
    return { id: value, label: entry?.description && !entry.own ? entry.label : label, blurb: entry?.description ?? "" };
  });
  const speed = bot.voiceSpeed ?? 1;
  const language = bot.voiceLanguage ?? "auto";
  return (
    <section data-bot-settings-section="voice-chat" aria-labelledby={`bot-voice-chat-${bot.id}`} className="flex flex-col gap-2">
      <h3 id={`bot-voice-chat-${bot.id}`} className={PANEL_LABEL}>{t("botPanel.voiceChat.title")}</h3>
      <div className={cn(PANEL_CARD, "py-1")}>
        <Row label={t("voiceMode.voice")}>
          {/* M-20261208-074: show the available voices as cards with their previews. */}
          <VoiceChoice
            bot={bot}
            voices={voices}
            selected={selectedVoice ?? ""}
            fallbackLabel={voiceOptions[0]?.label ?? ""}
            speed={speed}
            speeds={providerCallOptions(speaking).speeds}
            disabled={!speaking || !offeredTts.includes(speaking)}
            onVoice={(voice) => { writeVoiceForBot(bot.id, voice, undefined, speaking); }}
            onSpeed={readOnly ? undefined : (next) => onPatch({ voiceSpeed: next })}
            onPreview={(voice, signal) => testVoice(t("voiceProviders.sample"), {
              ...view, speed, voice, voices: speaking ? { ...view.voices, [speaking]: voice } : view.voices,
            }, bot.id, signal)}
          />
        </Row>
        <Row label={t("voiceMode.language")}>
          <span data-voice-chat="language" className="inline-flex min-w-0">
            <PillSelect
              value={language}
              ariaLabel={t("voiceMode.language")}
              disabled={readOnly}
              bordered
              options={voiceLanguageOptions()}
              onChange={(value) => onPatch({ voiceLanguage: value })}
            />
          </span>
        </Row>
        <label className="flex items-center justify-between gap-3 px-3 py-1.5 text-[14px] text-ink">
          {t("voiceMode.callHistory")}
          <input type="number" min={0} max={128} disabled={readOnly} key={bot.id + ":" + bot.callHistoryMessages}
            className="w-16 rounded-lg border border-hairline bg-panel px-2 py-1" defaultValue={bot.callHistoryMessages ?? 8}
            onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
            onBlur={({ currentTarget: field }) => {
              if (field.value && field.validity.valid) onPatch({ callHistoryMessages: field.valueAsNumber });
              else field.value = String(bot.callHistoryMessages ?? 8);
            }} />
        </label>
      </div>
    </section>
  );
}
