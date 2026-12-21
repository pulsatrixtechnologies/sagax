// The voice call pill: one dark rounded bar on the conversation header.
// Left to right: the bot's mascot, a row of dots that follow the call's
// voice level, then Settings, Transcript, Mic and a red Hang up. Push to
// talk, when that input is on, sits in front of Settings. The Settings card
// (hold, alerts, enrollment, preview) and the transcript open downward above
// the thread and close on Escape or a click outside. The card grows out of
// the row's bottom edge (MenuMotion useReveal); the row itself never moves.
// Clicking the mascot reduces the bar when the bot is not speaking.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { openCommandPalette } from "@/lib/command-palette-open";
import { Pause, Play, Search } from "lucide-react";

import { type Bot } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { plainErrorLine } from "@/lib/plain-error";
import { speaker } from "@/lib/tts";
import { fetchVoiceModeVoices, useVoiceModeStatus, type VoiceOption } from "@/lib/voice-mode/api";
import { voiceKeyLabel } from "@/lib/voice-mode/failure";
import type { CallControls } from "@/lib/voice-mode/live-call-store";
import type { CallState } from "@/lib/voice-mode/call-machine";
import { notifyCallSettings, useCallSettings, writeCallSettings } from "@/lib/voice-mode/call-settings";
import { useVoiceModeSettings, voiceSettingsForBot, writeVoiceForBot, writeVoiceModeSettings } from "@/lib/voice-mode/settings";
import { providerCallOptions, shownVoiceName } from "@/lib/voice-mode/provider-options";
import { forgetVoiceprint } from "@/lib/voice-mode/speaker-id";
import { mascotHex } from "@/lib/mascot";
import { CallBarRow } from "./CallBarRow";
import { isCatalogVoiceProvider, voiceProviderLabel, type VoiceTtsProvider } from "../../../shared/voice-providers";
import { REVEAL_MOTION_MS, REVEAL_SHELL_CLASS, reducedMotion, useReveal } from "../MenuMotion";
import type { LiveCallMetrics as CallMetrics } from "@/lib/voice-mode/live-call-store";
import { formatCallTime, phaseLabel } from "@/lib/voice-mode/call-labels";

export { formatCallTime, phaseLabel };
export { voiceAccessCardText, type VoiceAccessCard } from "./voice-access-card";
import type { VoiceAccessCard } from "./voice-access-card";
import { VoiceModeBarAlerts } from "./VoiceModeBarAlerts";
import { VoiceModeSettingsPanel, type Enrollment, type VoiceModeList } from "./VoiceModeSettingsPanel";
import { readableOr } from "../../../shared/human-id";
import { readableError } from "@/lib/plain-error";

/** The call's debug switch (localStorage "omb.voiceCall.debug"): the
 * settings card then shows the last answer's latency stages. */
function callDebug(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem("omb.voiceCall.debug") === "1";
  } catch {
    return false;
  }
}

export interface VoiceModeBarProps {
  /** the call runs on the realtime voice */
  realtime?: boolean;
  /** the provider that speaks the call's replies (#6331) */
  speech?: VoiceTtsProvider;
  bot: Bot;
  call: CallControls;
  state: CallState;
  /** the words recognized so far in the person's turn */
  heard: string;
  /** the bot's sentence now audible */
  caption?: string;
  note: string | null;
  /** show "Try again" with the note (default true): only the microphone's can be retried */
  noteRetry?: boolean;
  /** a passing notice ("another voice was ignored") */
  notice?: string | null;
  /** an access card: no xAI key serves this person */
  refusal: VoiceAccessCard | null;
  transcript: Array<{ id: string; who: "you" | "bot"; text: string; interrupted?: boolean; unheard?: string }>;
  metrics?: CallMetrics;
  onRetry(): void;
  onEnd(): void;
  /** when the call started (Date.now()); the bar's opening when absent */
  startedAt?: number;
  /** the card open at first (tests draw each state with it) */
  defaultPanel?: "settings" | "transcript";
  /** gallery / tests: voices without hitting the server */
  galleryVoices?: VoiceOption[];
  /** gallery / tests: a frozen dot row, so a capture does not sample audio */
  dotLevels?: readonly number[];
}

/** Time since the call started (or the bar opened), ticking once a second. */
function useCallElapsed(startedAt?: number): number {
  const [started] = useState(() => startedAt ?? Date.now());
  const [now, setNow] = useState(started);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return now - started;
}

/** Only a standalone provider diagnostic is a failure. A reply discussing
 * an HTTP status, and everything the person says, stay verbatim. */
function TranscriptReply({ text }: { text: string }) {
  const status = /^the vendor failed to answer \((HTTP 5\d\d), upstream_error\)\.?$/i.exec(text.trim())?.[1];
  const headline = status && plainErrorLine(status);
  if (!headline) return text;
  return (
    <>
      {headline}
      <details className="mt-1 break-words text-[12px] text-ink-secondary">
        <summary className="cursor-pointer">{t("chat.error.details")}</summary>
        {text}
      </details>
    </>
  );
}

type Panel = "settings" | "transcript" | null;

export function VoiceModeBar(props: VoiceModeBarProps) {
  const { bot, call, state, heard, caption, note, noteRetry = true, notice, refusal, transcript, metrics, onRetry, onEnd, defaultPanel, startedAt, galleryVoices, realtime, speech, dotLevels } = props;
  const dispatch = useStoreDispatch();
  // the voice of the provider this bot speaks with for this person
  const stored = useVoiceModeSettings();
  const readAloud = useMemo(() => voiceSettingsForBot(stored, bot.id), [stored, bot.id]);
  const provider = speech ?? (realtime ? "xai" as const : undefined);
  const settings = useMemo(() => provider
    ? { ...readAloud, tts: provider, voice: readAloud.voices[provider] ?? "" }
    : readAloud, [readAloud, provider]);
  const callSettings = useCallSettings();
  const voiceStatus = useVoiceModeStatus(bot.id);
  // the key that speaks this call: the first key of the speaking provider's
  // own (#6331: a call may run on OpenAI or ElevenLabs), else the old line
  const key = speech && voiceStatus?.keys?.some((candidate) => candidate.provider === speech)
    ? voiceStatus.keys.find((candidate) => candidate.provider === speech)
    : realtime ? voiceStatus?.keys?.find((candidate) => !candidate.provider || candidate.provider === "xai") : voiceStatus?.key;
  const keyProvider = key?.provider;
  const keyLine = speech && speech !== "xai"
    ? speech === "computer" ? t("providers.payer.computer") : voiceProviderLabel(speech, voiceStatus?.providers?.labels?.[speech])
    : key ? isCatalogVoiceProvider(keyProvider) ? voiceKeyLabel(key, t) : keyProvider && keyProvider !== "xai"
      ? t("voiceMode.keyLineProvider", { provider: voiceProviderLabel(keyProvider), key: voiceKeyLabel(key, t) })
      : t("voiceMode.keyLine", { key: voiceKeyLabel(key, t) })
    : null;
  const [panel, setPanel] = useState<Panel>(defaultPanel ?? null);
  const settingsOpen = panel === "settings";
  const transcriptOpen = panel === "transcript";
  const [list, setList] = useState<VoiceModeList | null>(null);
  const [voices, setVoices] = useState<VoiceOption[] | null>(galleryVoices ?? null);
  const [voicesError, setVoicesError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<{ id: string; loading: boolean } | null>(null);
  const elapsed = useCallElapsed(startedAt);
  const [enrollment, setEnrollment] = useState<Enrollment>(call.enrolled ? { state: "enrolled" } : { state: "none" });
  const pill = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const gear = useRef<HTMLButtonElement>(null);
  const bubble = useRef<HTMLButtonElement>(null);
  const cardId = useId();
  const callOptions = useMemo(() => providerCallOptions(settings.tts), [settings.tts]);
  const accent = mascotHex(bot.color);

  // another provider picked: its own voices
  const [voicesOf, setVoicesOf] = useState(settings.tts);
  if (voicesOf !== settings.tts) {
    setVoicesOf(settings.tts);
    if (!galleryVoices) {
      setVoices(null);
      setVoicesError(null);
    }
  }
  useEffect(() => {
    if (galleryVoices) {
      setVoices(galleryVoices);
      return;
    }
    if (!settingsOpen || voices !== null) return;
    const controller = new AbortController();
    fetchVoiceModeVoices(bot.id, controller.signal, provider).then(
      (list) => { if (!controller.signal.aborted) setVoices(list); },
      (error: unknown) => {
        if (!controller.signal.aborted) setVoicesError(readableError(error));
      },
    );
    return () => controller.abort();
  }, [bot.id, settingsOpen, voices, galleryVoices, provider]);

  // Expanded, the card closes on Escape (an open list first) or a click
  // anywhere outside the pill.
  useEffect(() => {
    if (!panel) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      if (list) return setList(null);
      (panel === "settings" ? gear : bubble).current?.focus();
      setPanel(null);
    };
    const onPointer = (event: PointerEvent) => {
      if (pill.current && event.target instanceof Node && !pill.current.contains(event.target)) {
        setPanel(null);
        setList(null);
      }
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPointer, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPointer, true);
    };
  }, [panel, list]);

  const muted = state.muted;
  const held = state.phase === "held";
  const status = phaseLabel(state.phase, muted);
  const line = state.phase === "hearing" || state.phase === "interrupted" ? heard : state.phase === "speaking" ? caption : "";
  const push = callSettings.input === "push";
  const time = formatCallTime(elapsed);

  // The transcript follows the conversation to its last line, before the
  // frame is painted (never a visible jump).
  const toLastLine = useCallback(() => {
    const element = scroller.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, []);
  const toTop = useCallback(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, []);
  useLayoutEffect(() => {
    if (transcriptOpen) toLastLine();
  }, [transcriptOpen, transcript.length, transcript[transcript.length - 1]?.text, line, toLastLine]);

  const preview = useCallback(
    (voiceId: string) => {
      if (previewing?.id === voiceId) {
        speaker.stop();
        setPreviewing(null);
        return;
      }
      call.interrupt();
      setPreviewing({ id: voiceId, loading: true });
      const raw = voices?.find((voice) => voice.id === voiceId)?.label ?? voiceId;
      const label = voiceId
        ? readableOr(shownVoiceName(raw, { provider: settings.tts }), t("ids.customVoice"))
        : t("voiceProviders.localDefault");
      const unsubscribe = speaker.subscribe((snapshot) => {
        if (snapshot.status === "speaking") setPreviewing((current) => (current?.id === voiceId ? { id: voiceId, loading: false } : current));
      });
      void speaker
        .speak(t("voiceMode.previewLine", { voice: label }), { botId: bot.id, voiceMode: { settings: { ...settings, voice: voiceId } } })
        .finally(() => {
          unsubscribe();
          setPreviewing((current) => (current?.id === voiceId ? null : current));
        });
    },
    [bot.id, call, previewing, settings, voices],
  );

  const enroll = useCallback(() => {
    setEnrollment({ state: "recording", share: 0 });
    void call.enroll((share) => setEnrollment({ state: "recording", share })).then((ok) => {
      setEnrollment(ok ? { state: "enrolled" } : { state: "failed" });
      if (ok) writeCallSettings({ onlyMyVoice: true });
      notifyCallSettings();
    });
  }, [call]);

  const forget = useCallback(() => {
    forgetVoiceprint();
    call.forgetVoice();
    setEnrollment({ state: "none" });
    notifyCallSettings();
  }, [call]);

  const toggle = (next: Exclude<Panel, null>) => {
    setPanel((open) => (open === next ? null : next));
    setList(null);
  };
  const alert = Boolean(refusal || note || notice);
  // What the card under the row shows: a panel, or an alert alone.
  const cardKey: string | null = panel ?? (alert ? "alert" : null);
  const expanded = cardKey !== null;
  // Closing, the card keeps drawing the panel it had while it folds away.
  const heldPanel = useRef<Panel>(panel);
  if (cardKey !== null) heldPanel.current = panel;
  const shownPanel = cardKey !== null ? panel : heldPanel.current;
  // Settings to Transcript (or back): the old panel fades out over the new
  // one fading in while the card takes the new height.
  const [lastPanel, setLastPanel] = useState<Panel>(panel);
  const [leaving, setLeaving] = useState<Exclude<Panel, null> | null>(null);
  if (panel !== lastPanel) {
    setLastPanel(panel);
    setLeaving(panel && lastPanel && !reducedMotion() ? lastPanel : null);
  }
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setLeaving(null), REVEAL_MOTION_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  const cardMotion = useReveal(expanded, cardKey, panel === "transcript" ? toLastLine : toTop);
  // Keep the pill fixed in the header (D-20261211-006). Its absolute
  // card borrows room from this column's dock, including during reveal,
  // when Details opens and when a narrow column hosts the pill itself.
  const shell = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const card = shell.current;
    const dock = card?.closest("[data-chat-column]")?.querySelector<HTMLElement>("[data-voice-call-dock]");
    if (!card || !dock) return;
    const reserve = () => {
      dock.style.marginBottom = `${card.offsetHeight + 8}px`;
    };
    reserve();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(reserve);
    observer?.observe(card);
    return () => {
      observer?.disconnect();
      dock.style.removeProperty("margin-bottom");
    };
  }, [cardMotion.shown]);

  const body = (which: Exclude<Panel, null>) => which === "settings" ? (
    <>
      {realtime && !keyLine && <p className="px-1 text-[12px] text-ink-secondary">{t("voiceMode.call.realtimeVoiceHint")}</p>}
      <VoiceModeSettingsPanel
        settings={settings}
        voices={voices}
        voicesError={voicesError}
        open={list}
        previewing={previewing}
        onOpen={setList}
        onChange={({ voice, ...rest }) => {
          if (voice !== undefined) writeVoiceForBot(bot.id, voice, undefined, provider);
          if (Object.keys(rest).length) writeVoiceModeSettings(rest);
        }}
        onPreview={preview}
        call={callSettings}
        enrollment={enrollment}
        onCallChange={(patch) => writeCallSettings(patch)}
        onEnroll={enroll}
        onForget={forget}
        latency={callDebug() ? metrics?.stages ?? null : null}
        keyLine={keyLine}
        speeds={callOptions.speeds}
        languages={callOptions.languages}
        bot={bot}
        accent={accent}
      />
      <button
        type="button"
        aria-pressed={held}
        data-voice-hold
        onClick={() => (held ? call.resume() : call.hold())}
        className={cn("mb-1 flex w-full items-center justify-center gap-2 rounded-lg bg-raised px-3 py-1.5 text-[13px] hover:brightness-110", held ? "text-warning" : "text-ink")}
      >
        {held ? <Play size={14} /> : <Pause size={14} />}
        {held ? t("voiceMode.resume") : t("voiceMode.hold")}
      </button>
    </>
  ) : (
    <div aria-label={t("voiceMode.transcript")} data-voice-transcript>
      <div className="mb-2 flex items-baseline justify-between gap-2 text-[11.5px] text-ink-tertiary" data-voice-transcript-head>
        <span className="truncate">{bot.name}</span>
        <button
          type="button"
          aria-label={t("shortcuts.item.searchEverything")}
          title={t("shortcuts.item.searchEverything")}
          className="rounded p-1 hover:bg-raised hover:text-ink focus-visible:outline-focus"
          onClick={() => { setPanel(null); openCommandPalette(); }}
        >
          <Search size={14} />
        </button>
        <span className="shrink-0 tabular-nums" data-voice-timer>{time} · {status}</span>
      </div>
      {transcript.length === 0 && !line ? (
        <div className="py-1 text-[13px] text-ink-tertiary">{t("voiceMode.transcriptEmpty")}</div>
      ) : (
        <div className="flex flex-col gap-1.5 text-[13px] leading-snug">
          {transcript.map((entry) => (
            <div
              key={entry.id}
              className={cn("max-w-[85%] rounded-2xl px-3 py-1.5", entry.who === "you" ? "self-end rounded-br-md bg-raised text-ink" : "self-start rounded-bl-md bg-inset text-ink")}
              data-voice-line={entry.who}
              data-voice-interrupted={entry.interrupted ? "" : undefined}
            >
              {entry.who === "bot" ? <TranscriptReply text={entry.text} /> : entry.text}
              {entry.interrupted && <span className="ml-1.5 rounded bg-panel/60 px-1 text-[11px] text-ink-tertiary">{t("voiceMode.interruptedMark")}</span>}
              {entry.unheard && (
                <span className="mt-0.5 block text-[12px] text-ink-tertiary" data-voice-unheard>
                  {t("voiceMode.unheardMark")} <span className="italic">{entry.unheard}</span>
                </span>
              )}
            </div>
          ))}
          {line && (
            <div
              className={cn("max-w-[85%] rounded-2xl px-3 py-1.5 opacity-70", state.phase === "speaking" ? "self-start rounded-bl-md bg-inset" : "self-end rounded-br-md bg-raised")}
              data-voice-line="live"
            >
              {line}
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <section
      ref={pill}
      className="@container/callpill window-no-drag pointer-events-auto relative mx-auto w-full max-w-[420px] text-ink"
      aria-label={t("voiceMode.callWith", { name: bot.name })}
      data-voice-bar
      data-voice-pill
      data-voice-panel={panel ?? (alert ? "alert" : "none")}
      data-voice-phase={state.phase}
      data-voice-first-audio-ms={metrics?.firstAudioMs}
      data-voice-sent-ms={metrics?.sentMs}
      data-voice-duck-ms={metrics?.duckMs}
      data-voice-bargein-ms={metrics?.bargeInMs}
      data-voice-utterance={metrics?.utteranceId}
      data-voice-endpoint-ms={call.endpointMs}
      data-voice-models={call.modelsReady ? "on-device" : "level"}
      data-voice-engine={props.realtime ? "realtime" : "pipeline"}
    >
      <span className="sr-only" aria-live="polite" data-voice-status>{line || status}</span>
      <CallBarRow
        bot={bot}
        state={state}
        call={call}
        accent={accent}
        time={time}
        status={status}
        push={push}
        muted={muted}
        held={held}
        expanded={expanded}
        settingsOpen={settingsOpen}
        transcriptOpen={transcriptOpen}
        gear={gear}
        bubble={bubble}
        cardId={cardId}
        toggle={toggle}
        onEnd={onEnd}
        dotLevels={dotLevels}
      />
      {cardMotion.shown && (
        <div ref={shell} className={cn("absolute inset-x-0 top-full z-10 -mt-px overflow-hidden rounded-b-[22px]", REVEAL_SHELL_CLASS)} data-voice-card-motion {...cardMotion.shellProps} {...cardMotion.exitProps}>
          <div id={cardId} className="overflow-hidden border border-t border-hairline bg-elevated" data-voice-card>
            <div ref={scroller} className="max-h-[min(55vh,360px)] overflow-y-auto px-3 py-2.5" data-voice-callbar-panels>
              {shownPanel && (
                <div key={shownPanel} className={leaving ? "animate-card-fade-in" : undefined} data-voice-card-body={shownPanel}>
                  {body(shownPanel)}
                </div>
              )}
              <VoiceModeBarAlerts
                refusal={refusal}
                note={note}
                notice={notice}
                noteRetry={noteRetry}
                onRetry={onRetry}
                onOpenProviders={() => dispatch({ type: "toggleAppSettings", open: true, section: "providers" })}
              />
            </div>
          </div>
          {leaving && (
            // the panel just left: a picture of it, fading out over the new one
            <div aria-hidden inert className="animate-card-fade-out pointer-events-none absolute inset-x-0 top-0 border-t border-transparent" data-voice-card-leaving={leaving}>
              <div className="flex max-h-[min(55vh,360px)] flex-col justify-end overflow-hidden px-3 py-2.5">
                {body(leaving)}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
