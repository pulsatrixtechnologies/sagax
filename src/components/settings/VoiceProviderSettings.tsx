// Who speaks and who hears (2026-10-29, shared/voice-providers.ts): the
// bot's voice (xAI, OpenAI or ElevenLabs), the speech to text (xAI or
// OpenAI) and the voice itself, with "Test the voice". In Settings > Voice
// it is the person's own choice; in Edit bot > Voice it is this bot's, for
// this person ("Same as my settings" by default). Only the providers the
// person has a usable key for are offered (the server's status). A
// provider that fails or reaches its limit gives way to another one by
// itself, and the thread's Events tab says so. Kept in the person's synced
// voice preference (`omb.voiceMode.v1`): the desktop, the web and the
// iPhone follow the same choice.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Volume2 } from "lucide-react";

import { cn } from "@/lib/cn";
import { desktopCapabilitiesNow } from "@/lib/desktop";
import { t } from "@/lib/i18n";
import { providerLabel, shownVoiceName, voiceOptionLabel } from "@/lib/voice-mode/provider-options";
import { fetchProviderVoices, fetchVoiceProviders, testVoice, type VoiceOption } from "@/lib/voice-mode/api";
import {
  useVoiceModeSettings,
  voiceSettingsForBot,
  writeBotVoiceChoice,
  writeVoiceForBot,
  writeVoiceModeSettings,
  writeVoiceProviders,
} from "@/lib/voice-mode/settings";
import { useStoreOptional } from "@/state/store";
import { inheritedVoicePreference, type VoiceModeStatus } from "../../../shared/voice-mode";
import {
  isCatalogVoiceProvider,
  isLocalSpeechVoiceProvider,
  voiceRoleAvailable,
  type VoiceSttChoice,
  type VoiceSttProvider,
  type VoiceTtsChoice,
  type VoiceTtsProvider,
} from "../../../shared/voice-providers";
import { CompactRow, DescribedRow, GROUP_CARD, PILL, PillSelect, SettingsGroup, Switch, useSettingsSurface, type PillOption } from "../SettingsPrimitives";
import { VoiceBackupLoadingRow, VoiceBackupRow, backupChoice, type BackupValue } from "./VoiceBackupRow";
import { readableError } from "@/lib/plain-error";

type Pick<P extends string> = "inherit" | "auto" | P;

/** The options of one role: the providers offered, the one picked kept
 * even when its key went away (named so). */
export function providerOptions<P extends VoiceTtsProvider>(offered: readonly P[], picked: Pick<P>, inherit: string | null, providers?: VoiceModeStatus["providers"]): Array<PillOption<Pick<P>>> {
  const options: Array<PillOption<Pick<P>>> = [inherit !== null
    ? { value: "inherit", label: inherit } : { value: "auto", label: t("voiceProviders.auto") }];
  for (const provider of offered) options.push({ value: provider, label: providerLabel(provider, providers) });
  if (picked !== "inherit" && picked !== "auto" && !offered.includes(picked)) {
    const name = providerLabel(picked, providers);
    options.push({ value: picked, label: isCatalogVoiceProvider(picked)
      ? `${name} (${t("orgComputer.state.unavailable")})` : t("voiceProviders.noKey", { provider: name }) });
  }
  return options;
}

/** The providers this person may use and the voices of the one that speaks,
 * for one bot or for the person (shared by Edit bot > Voice and the bot
 * panel's Voice chat card, #2125). */
// Voices already read, per provider and bot: the picker shows the current
// voice by name at once on the next open instead of a loading label (#2125).
const voiceListCache = new Map<string, VoiceOption[]>();

export function useVoicePicker(botId?: string, ownVoice?: string) {
  const settings = useVoiceModeSettings();
  const provider = useStoreOptional()?.state.config?.tts?.provider ?? "elevenlabs";
  // The bot record belongs to the installation's provider. Keep personal
  // per-bot picks first, just as voice notes do, including for previews.
  const preference = botId && ownVoice
    ? inheritedVoicePreference(settings, settings, botId, { provider, voice: ownVoice })
    : settings;
  const view = voiceSettingsForBot(preference, botId);
  const [resolution, setResolution] = useState<{ botId?: string; tts: VoiceTtsChoice; stt: VoiceSttChoice; status: VoiceModeStatus } | null>(null);
  const status = resolution?.botId === botId ? resolution?.status ?? null : null;
  const currentResolution = resolution?.botId === botId && resolution?.tts === view.tts && resolution?.stt === view.stt;
  const [failed, setFailed] = useState<string | null>(null);
  const [voices, setVoices] = useState<VoiceOption[] | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(null);
    fetchVoiceProviders(botId, controller.signal, { tts: view.tts, stt: view.stt }).then((next) => {
      if (!controller.signal.aborted) setResolution({ botId, tts: view.tts, stt: view.stt, status: next });
    }, (error: unknown) => {
      if (!controller.signal.aborted) setFailed(readableError(error));
    });
    return () => controller.abort();
  }, [botId, view.tts, view.stt]);

  const offeredTts = status?.providers?.tts ?? [];
  const offeredStt = status?.providers?.stt ?? [];
  // the provider whose voice is picked: the one chosen, else the one the server starts with
  const speaking: VoiceTtsProvider | undefined = view.tts !== "auto" ? view.tts : currentResolution ? status?.tts ?? offeredTts.find((id) => !isCatalogVoiceProvider(id)) : undefined;

  useEffect(() => {
    if (!speaking || !offeredTts.includes(speaking)) { setVoices(null); return; }
    const controller = new AbortController();
    const cacheKey = `${speaking}:${botId ?? ""}`;
    setVoices(isCatalogVoiceProvider(speaking) ? null : voiceListCache.get(cacheKey) ?? null);
    fetchProviderVoices(speaking, botId, controller.signal).then((next) => {
      if (controller.signal.aborted) return;
      if (!isCatalogVoiceProvider(speaking)) voiceListCache.set(cacheKey, next);
      setVoices(next);
    }, () => { if (!controller.signal.aborted) setVoices([]); });
    return () => controller.abort();
    // offeredTts is derived from status: its identity follows it
  }, [speaking, botId, status]); // eslint-disable-line react-hooks/exhaustive-deps

  const savedVoice = speaking ? view.voices[speaking] ?? "" : "";
  const onlyDefault = voices?.length === 1 && voices[0]?.id === "";
  const unlistedVoice = Boolean(savedVoice && !(voices ?? []).some((voice) => voice.id === savedVoice));
  const staleLocalVoice = Boolean(speaking && isLocalSpeechVoiceProvider(speaking) && voices?.length && unlistedVoice);
  // Keep the default actionable if a previous voice is no longer listed.
  const selectedVoice = staleLocalVoice ? undefined : savedVoice;
  const voiceOptions: Array<PillOption<string>> = [
    { value: "", label: t(onlyDefault ? "voiceProviders.localDefault" : "voiceProviders.default") },
    ...(!staleLocalVoice && unlistedVoice ? [{ value: savedVoice, label: shownVoiceName(savedVoice, { provider: speaking }) }] : []),
    ...(voices ?? []).filter((voice) => voice.id).map((voice) => voice.locale && speaking === "system" ? {
      value: voice.id,
      label: shownVoiceName(voice.label, { provider: speaking }),
      hint: voice.description ?? voice.locale,
      triggerSuffix: voice.locale,
    } : {
      value: voice.id,
      label: voice.own ? t("voiceProviders.ownVoice", { voice: voice.label }) : voice.description ? `${shownVoiceName(voice.label, { provider: speaking })} (${voice.description})` : voiceOptionLabel(voice, speaking),
    }),
  ];

  return { settings, view, status, currentResolution, failed, voices, offeredTts, offeredStt, speaking, selectedVoice, voiceOptions, staleLocalVoice };
}

/** The chosen voice keeps at least this much of its row (#10221). */
export const VOICE_NAME = "inline-flex min-w-0 flex-[1_1_13rem] justify-end";

/** The voice and its test button, which goes under it when the two no longer fit. */
export function VoiceAndTest({ children }: { children: ReactNode }) {
  return <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">{children}</div>;
}

/** `title` and `after` (#4457): Providers' Voice card names itself "Voice"
 * and ends on its Live calls row. */
export function VoiceProviderSettings({ bot, title, after }: { bot?: { id: string; name: string; voice?: string }; title?: string; after?: ReactNode }) {
  const botId = bot?.id;
  const { settings, view, status, currentResolution, failed, offeredTts, offeredStt, speaking, selectedVoice, voiceOptions, staleLocalVoice } = useVoicePicker(botId, bot?.voice);
  const [testing, setTesting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const plain = useSettingsSurface() === "plain";

  useEffect(() => () => { audio.current?.pause(); }, []);

  const own = botId ? settings.bots?.[botId] : undefined;
  const personTts = settings.tts ?? "auto";
  const personStt = settings.stt ?? "auto";
  const inheritLabel = (picked: VoiceTtsChoice) => t("voiceProviders.inherit", { provider: picked === "auto" ? t("voiceProviders.auto") : providerLabel(picked, status?.providers) });
  const ttsValue: Pick<VoiceTtsProvider> = botId ? (own?.tts ?? "inherit") : personTts;
  const sttValue: Pick<VoiceSttProvider> = botId ? (own?.stt ?? "inherit") : personStt;

  const chooseTts = (next: Pick<VoiceTtsProvider>) => {
    setNote(null);
    if (!botId) writeVoiceProviders({ tts: next === "inherit" ? "auto" : next });
    else writeBotVoiceChoice(botId, { ...own, tts: next === "inherit" ? undefined : next });
  };
  const chooseStt = (next: Pick<VoiceSttProvider>) => {
    if (!botId) writeVoiceProviders({ stt: next === "inherit" ? "auto" : next });
    else writeBotVoiceChoice(botId, { ...own, stt: next === "inherit" ? undefined : next });
  };
  // The backup (D-20261215-007): one choice for the voice and the
  // transcription, in the same synced preference (#8130).
  const chooseBackup = (next: BackupValue) => {
    const backup = backupChoice(next);
    if (!botId) writeVoiceProviders(backup);
    else writeBotVoiceChoice(botId, { ...own, ...backup });
  };

  const test = async () => {
    setTesting(true);
    setNote(null);
    try {
      const preview = staleLocalVoice && speaking ? { ...view, voice: "", voices: { ...view.voices, [speaking]: "" } } : view;
      const clip = await testVoice(t("voiceProviders.sample"), preview, botId);
      audio.current?.pause();
      const player = new Audio(URL.createObjectURL(clip));
      audio.current = player;
      player.onended = () => URL.revokeObjectURL(player.src);
      await player.play().catch(() => {});
    } catch (error) {
      setNote(t("voiceProviders.testFailed", { error: readableError(error) }));
    } finally {
      setTesting(false);
    }
  };

  // #2080 (L1): Auto says what it picked, in grey ("Auto picks xAI").
  const autoTts = ttsValue === "auto" || (ttsValue === "inherit" && personTts === "auto");
  const autoStt = sttValue === "auto" || (sttValue === "inherit" && personStt === "auto");
  const effective = (on: boolean, provider: VoiceTtsProvider | undefined) => on && currentResolution && provider
    ? <span data-voice-effective={provider}>{t("voice.auto.effective", { provider: providerLabel(provider, status?.providers) })}</span>
    : undefined;

  const none = status !== null && !offeredTts.length && !offeredStt.length && view.tts === "auto" && view.stt === "auto";
  // #10569: the filler choice is the person's own, not a bot's, and holds for
  // whatever hears them: a provider, or the Mac's own dictation. With neither
  // there is nothing to choose, so no row. It waits for the provider rows.
  const hears = !botId && (status || failed) && (
    (status && voiceRoleAvailable(status.providers?.stt, view.stt, status.available))
    || (desktopCapabilitiesNow().dictation.available && Boolean(window.ogb?.speechStart))
  );
  const body = (
    <>
      {failed && (!status || !currentResolution) && <DescribedRow label={t("voiceProviders.tts")} description={failed} />}
      {none && <DescribedRow label={t("voiceProviders.tts")} description={t("voiceProviders.none")} />}
      {status && !none && (
        <>
          <DescribedRow label={t("voiceProviders.tts")} help={t("voiceProviders.fallbackNote")} description={effective(autoTts, status.tts)} rowId="voiceProviders.tts">
            <PillSelect<Pick<VoiceTtsProvider>>
              value={ttsValue}
              ariaLabel={t("voiceProviders.tts")}
              options={providerOptions(offeredTts, ttsValue, botId ? inheritLabel(personTts) : null, status.providers)}
              onChange={chooseTts}
            />
          </DescribedRow>
          <CompactRow label={t("voiceProviders.voice")} rowId="voiceProviders.voice">
            <VoiceAndTest>
              <span data-voice-provider-voice={speaking ?? ""} className={VOICE_NAME}>
                <PillSelect
                  value={selectedVoice}
                  placeholder={voiceOptions[0]?.label}
                  ariaLabel={t("voiceProviders.voiceOf", { provider: speaking ? providerLabel(speaking, status.providers) : "" })}
                  disabled={!speaking}
                  options={voiceOptions}
                  onChange={(voice) => { setNote(null); writeVoiceForBot(botId, voice, undefined, speaking); }}
                />
              </span>
              <button
                type="button"
                data-voice-provider-test=""
                onClick={() => void test()}
                disabled={testing || !speaking || !offeredTts.length}
                aria-label={t("voiceProviders.test")}
                className={cn(PILL, "shrink-0 gap-1.5 whitespace-nowrap disabled:cursor-not-allowed")}
              >
                <Volume2 size={13} aria-hidden="true" /> {t("voiceProviders.test")}
              </button>
            </VoiceAndTest>
          </CompactRow>
          <DescribedRow label={t("voiceProviders.stt")} help={t("voiceProviders.sttHelp")} description={effective(autoStt, status.stt)} rowId="voiceProviders.stt">
            <PillSelect<Pick<VoiceSttProvider>>
              value={sttValue}
              ariaLabel={t("voiceProviders.stt")}
              options={providerOptions(offeredStt, sttValue, botId ? inheritLabel(personStt) : null, status.providers)}
              onChange={chooseStt}
            />
          </DescribedRow>
          <VoiceBackupRow
            botId={botId}
            own={own}
            person={settings.ttsBackup ?? settings.sttBackup}
            view={view}
            primary={(() => { const p = view.tts !== "auto" ? view.tts : status.tts; return p ? providerLabel(p, status.providers) : t("voiceProviders.auto"); })()}
            offeredTts={offeredTts}
            offeredStt={offeredStt}
            onChange={chooseBackup}
          />
        </>
      )}
      {hears && (
        <DescribedRow
          label={t("voiceProviders.removeFillers")}
          description={t("voiceProviders.removeFillersHelp")}
          rowId="dictationFillers"
        >
          <Switch
            checked={settings.removeFillers !== false}
            aria-label={t("voiceProviders.removeFillers")}
            onClick={() => writeVoiceModeSettings({ removeFillers: settings.removeFillers === false })}
          />
        </DescribedRow>
      )}
      {!status && !failed && <VoiceBackupLoadingRow />}
      {note && <p role="alert" className={cn(plain ? "px-4" : "px-3.5", "pb-2 text-[12px] text-danger")}>{note}</p>}
    </>
  );

  if (bot) {
    // The bot's profile page (#2313): a plain card with its grey label.
    if (plain) return <div data-voice-providers="bot"><SettingsGroup title={t("voiceProviders.title")} groupId="botVoiceProviders">{body}</SettingsGroup></div>;
    return <div className={GROUP_CARD} data-voice-providers="bot">{body}</div>;
  }
  return (
    <div data-settings-card="voice.providers" data-voice-providers="person">
      <SettingsGroup title={title ?? t("voiceProviders.title")} groupId="voiceProviders">{body}{after}</SettingsGroup>
    </div>
  );
}
