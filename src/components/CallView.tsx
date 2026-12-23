import { useCallConversation } from "./voice-mode/useCallConversation";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { MOTION_MS } from "@/lib/motion";
import { AudioLines, PhoneOff } from "lucide-react";
import { MENU_ROW } from "./menu-look";
import { CTA_CIRCLE, CTA_DEFAULT, CTA_TONED, ctaStyle, type BotCtaColors } from "@/lib/voice-cta";

import { useShowThreads } from "@/lib/thread-preferences";
import { openBot, type Bot } from "@/state/store";
import { useStoreDispatch, useStoreGetter, useStoreSelector } from "@/state/store-selector";
import { cn } from "@/lib/cn";
import { useMenuMotion } from "./MenuMotion";
import { endCall, startCall, useOnCall } from "@/lib/call";
import { localSystemVoiceActive } from "@/lib/local-voice";
import { track } from "@/lib/analytics";
import { useDesktopCapabilities } from "./DesktopCapabilities";
import { callCapabilityHelp } from "@/lib/call-capability";
import { callBackupRoute, callVoiceRoute, useVoiceModeCheck, useVoiceModeStatus, type LocalCallRoute } from "@/lib/voice-mode/api";
import { RealtimeCallEngine } from "./voice-mode/RealtimeCall";
import { managedProfile } from "@/lib/profile-management";
import { VoiceModeCallButton } from "./voice-mode/VoiceModeCallButton";
import { t } from "@/lib/i18n";
import type { VoiceModeStatus } from "../../shared/voice-mode";
import { isCatalogVoiceProvider } from "../../shared/voice-providers";
import { useVoiceModeSettings, voiceSettingsForBot } from "@/lib/voice-mode/settings";
import { LiveCall, LiveCallEngine } from "./voice-mode/LiveCall";
import { CallReducedPill } from "./LiveCallPill";
import { useCallBarFolded } from "@/lib/voice-mode/call-bar-fold";
import { useCallBarFitsHeader } from "@/lib/voice-mode/call-bar-fit";
import { useCallSettings } from "@/lib/voice-mode/call-settings";
import { liveCallNow, type LiveCallData } from "@/lib/voice-mode/live-call-store";

/** An organization server: the server says so in voice mode's status, and
 * the session's viewer is managed by Perspicax. There, voice mode is the
 * only call (VoiceModeCallButton) and the legacy gate never shows. */
export function useOrganizationCall(botId?: string): boolean {
  // #3624: the viewer only, so another bot's frame renders nothing here
  const managed = useStoreSelector((state) => managedProfile(state.config?.viewer) !== null);
  const check = useVoiceModeCheck(botId ?? "");
  return (check.state === "ready" && check.status.organization === true) || managed;
}

/** The composer's Voice button. `tone`: the open bot's color (src/lib/voice-cta.ts).
 * `onStart`: the person started a voice conversation from it. */
export function CallButton({ bot, tone, onStart, menu }: { bot: Bot; menu?: boolean; tone?: BotCtaColors | null; onStart?: () => void }) {
  const voiceMode = useVoiceModeStatus(bot.id);
  const organization = useOrganizationCall(bot.id);
  if (organization) {
    return (
      <VoiceModeCallButton
        menu={menu}
        targetId={bot.id}
        targetName={bot.name}
        botId={bot.id}
        tone={tone}
        onStart={() => { onStart?.(); track("call_started", { driver: bot.modelSelection?.instanceId, voice: "xai" }); }}
      />
    );
  }
  return (
    <CallTargetButton
      menu={menu}
      targetId={bot.id}
      targetName={bot.name}
      voices={[bot.voice]}
      setupBotId={bot.id}
      requireExplicitVoices={false}
      voiceMode={voiceMode}
      tone={tone}
      onStart={() => { onStart?.(); track("call_started", { driver: bot.modelSelection?.instanceId, ...(voiceMode?.available ? { voice: "xai" } : {}) }); }}
    />
  );
}

export function CallTargetButton({
  menu,
  targetId,
  targetName,
  voices,
  setupBotId,
  requireExplicitVoices,
  voiceMode,
  onStart,
  tone,
}: {
  menu?: boolean;
  targetId: string;
  targetName: string;
  voices: Array<string | undefined>;
  /** Agent profile to open when voice setup is missing (rooms choose a member). */
  setupBotId?: string;
  /** Rooms cannot rely on one workspace fallback for multiple speakers. */
  requireExplicitVoices: boolean;
  /** Voice mode with xAI (server/voice/voice-mode.ts): when available it carries
   * the call on any desktop (macOS, Windows) or browser, without the macOS
   * dictation helper. */
  voiceMode?: VoiceModeStatus | null;
  onStart: () => void;
  /** The open bot's color for the fill; absent: the skin's ink. */
  tone?: BotCtaColors | null;
}) {
  const dispatch = useStoreDispatch();
  const getState = useStoreGetter();
  // #3624: the voice settings only, so another bot's frame renders nothing here
  const tts = useStoreSelector((state) => state.config?.tts);
  const showThreads = useShowThreads();
  const { capabilities, ready: capabilitiesReady } = useDesktopCapabilities();
  const active = useOnCall() === targetId;
  const settings = useVoiceModeSettings();
  const route = setupBotId ? callVoiceRoute(voiceMode, setupBotId, settings) : null;
  const callReady = Boolean(route);
  const localUnavailable = voiceMode && isCatalogVoiceProvider(voiceSettingsForBot(settings, setupBotId).tts);
  const realtimeOnly = !requireExplicitVoices;
  const nativeHelp = capabilitiesReady
    ? callCapabilityHelp(capabilities, Boolean(window.ogb?.speechStart))
    : null;
  const capabilityHelp = callReady
    ? null
    : realtimeOnly
      ? { label: t(localUnavailable ? "voiceMode.unavailableTitle" : "voiceMode.realtimeNeededLabel"), reason: t(localUnavailable ? "voiceProviders.error.unreachable" : "voiceMode.needsXaiKeyReason") }
      : nativeHelp && voiceMode && !voiceMode.available
        ? { label: t("voiceMode.needsXaiKeyLabel"), reason: t("voiceMode.needsXaiKeyReason") }
        : nativeHelp;
  const supported = callReady || (!realtimeOnly && capabilitiesReady && !capabilityHelp);
  const localVoice = localSystemVoiceActive();
  const configured = callReady || localVoice || Boolean(tts?.configured);
  const everyTargetHasVoice = voices.length > 0 && voices.every((voice) => Boolean(voice));
  const voiceReady =
    callReady ||
    localVoice ||
    (configured && (requireExplicitVoices ? everyTargetHasVoice : Boolean(tts?.ready || everyTargetHasVoice)));
  const unavailable = !active && (realtimeOnly ? !callReady : (!capabilitiesReady && !callReady) || !supported || !voiceReady);
  const voiceSetupRequired = realtimeOnly ? !callReady : capabilitiesReady && supported && !voiceReady;
  const [helpOpen, setHelpOpen] = useState(false);
  const helpMotion = useMenuMotion(Boolean(unavailable && helpOpen));
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const helpId = useId();
  const label = active
    ? t("callView.hangUpOn", { name: targetName })
    : callReady
      ? t("voiceMode.start", { name: targetName })
      : realtimeOnly && capabilityHelp
      ? capabilityHelp.label
      : !capabilitiesReady
      ? t("callView.checkingAvailability")
      : !supported
        ? capabilityHelp?.label ?? t("callView.unavailable")
        : !configured
          ? t("callView.setupVoice")
          : !voiceReady
            ? t("callView.pickVoice")
            : t("callView.callName", { name: targetName });

  const reason = callReady
    ? ""
    : realtimeOnly && capabilityHelp
    ? capabilityHelp.reason
    : !capabilitiesReady
    ? t("callView.checkingReason")
    : capabilityHelp
      ? capabilityHelp.reason
        : !configured
          ? t("callView.setupReason")
          : !voiceReady
            ? voices.length > 1
              ? t("callView.groupVoiceReason")
              : t("callView.chooseVoiceReason")
            : "";

  useEffect(() => {
    if (!helpOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setHelpOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Taken: a panel that holds this button stays open (BotSettingsDialog).
      event.preventDefault();
      setHelpOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [helpOpen]);

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        onClick={() => {
          if (active) return endCall(targetId);
          if (unavailable) {
            setHelpOpen((open) => !open);
            return;
          }
          onStart();
          startCall(targetId);
        }}
        aria-expanded={unavailable ? helpOpen : undefined}
        aria-controls={unavailable ? helpId : undefined}
        role={menu ? "menuitem" : undefined}
        data-call-target={targetId}
        data-voice-mode={route?.kind === "local" ? "local" : callReady ? "xai" : undefined}
        aria-label={label}
        title={label}
        data-composer-voice=""
        style={active ? undefined : ctaStyle(tone)}
        className={menu ? MENU_ROW : cn(
          CTA_CIRCLE,
          active
            ? "bg-danger text-white hover:brightness-110"
            : tone
              ? CTA_TONED
              : unavailable
                ? "bg-raised text-ink-tertiary"
                : CTA_DEFAULT,
        )}
      >
        {active ? <PhoneOff size={15} /> : <AudioLines size={16} strokeWidth={2.25} />}
        {menu && label}
        {unavailable && (
          <span className="absolute right-1 top-1 size-1.5 rounded-full bg-warning ring-2 ring-app" aria-hidden="true" />
        )}
      </button>

      {helpMotion.shown && (
        <div
          id={helpId}
          role="group"
          aria-label={t("callView.unavailable")}
          className={cn(menu ? "w-64 p-2" : "absolute bottom-full right-0 z-30 mb-2 w-[280px] rounded-xl border border-hairline popover-surface bg-panel p-3 text-left shadow-2xl", helpMotion.className)} {...helpMotion.exitProps}
        >
          <div className="text-[13px] font-medium text-ink">{t("callView.unavailable")}</div>
          <div className="mt-1 text-[12px] leading-[1.45] text-ink-secondary">{reason}</div>
          {voiceSetupRequired && (
            <button
              type="button"
              onClick={() => {
                setHelpOpen(false);
                // A room's member opens on its main thread when threads are hidden.
                const setupBot = setupBotId && setupBotId !== targetId ? getState().bots.find((candidate) => candidate.id === setupBotId) : undefined;
                if (setupBot) openBot(dispatch, setupBot, showThreads);
                dispatch({ type: "toggleSettings", open: true, section: "voice" });
              }}
              className="mt-2.5 rounded-lg bg-accent px-3 py-1.5 text-[12px] font-medium text-accent-ink hover:brightness-110"
            >
              {t("callView.openAgentSettings")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Voice mode's call engine, once for the whole window: it runs the call of
 * the bot on the line whatever the app shows (another bot, settings) and
 * whoever started it (the app's call button or the desktop mascot). The
 * app's pill and the mascot's only show it (live-call-store.ts). */
export function CallEngineHost() {
  const id = useOnCall();
  // #3624: the bot on the line only, so another bot's frame renders nothing here
  const bot = useStoreSelector((state) => id ? state.bots.find((candidate) => candidate.id === id) : undefined);
  const voiceMode = useVoiceModeStatus(bot?.id ?? "");
  if (!bot || !voiceMode) return null;
  return <BotCallEngine key={bot.id} bot={bot} status={voiceMode} />;
}

function BotCallEngine({ bot: selected, status }: { bot: Bot; status: VoiceModeStatus }) {
  const bot = useCallConversation(selected);
  const [route] = useState(() => callVoiceRoute(status, bot.id));
  const [fallback, setFallback] = useState<{ previous: Pick<LiveCallData, "startedAt" | "state" | "transcript"> | null }>();
  // D-20261215-007: the realtime voice refused the call, the backup the person chose takes it, once
  const [backup, setBackup] = useState<LocalCallRoute | null>(null);
  if (!route) return null;
  if (backup) return <LiveCallEngine bot={bot} route={backup} onLocalUnavailable={() => {}} />;
  if (route.kind === "local" && !fallback) {
    return <LiveCallEngine bot={bot} route={route} onLocalUnavailable={() => {
      const previous = liveCallNow();
      const resume = previous?.botId === bot.id
        ? { startedAt: previous.startedAt, state: previous.call.current, transcript: previous.transcript }
        : null;
      setFallback((current) => current ?? { previous: resume });
    }} />;
  }
  return (
    <RealtimeCallEngine
      bot={bot}
      priorCall={fallback?.previous}
      localUnavailable={Boolean(fallback) || (route.kind === "realtime" && route.localUnavailable)}
      onNote={(code) => {
        const next = fallback ? null : callBackupRoute(route, code);
        if (next) setBackup(next);
      }}
    />
  );
}

/** The older call's full overlay. Voice mode docks its bar at the top of
 * the chat column instead (VoiceCallDock). */
export function CallOverlay(_props: { bot: Bot }) {
  // the dictation plus text to speech call is never a call any more (the maintainer,
  //  2026-11-02): the call button says to set up the realtime voice instead
  return null;
}

/** Same length as `--animate-call-dock-out` in styles.css. */
const CALL_DOCK_EXIT_MS = MOTION_MS.micro;

/** Voice mode: on a wide main column the bar itself is the header center.
 * This dock keeps a short spacer so the date sits under that 68px pill.
 * A side column, or a main column too narrow for the bar, draws the bar
 * in the stack, in flow, never clipped. Folded, a side column keeps the
 * reduced pill and the live call mounted. When the call ends, that row
 * folds away. */
export function VoiceCallDock({ bot, place = "header" }: { bot: Bot; place?: "header" | "flow" }) {
  const live = useOnCall() === bot.id;
  const folded = useCallBarFolded();
  const side = place === "flow";
  const narrow = !useCallBarFitsHeader(useCallSettings().input === "push");
  const flow = side || narrow;
  const showing = live && !folded && flow;
  const motion = useMenuMotion(showing);
  const dock = useRef<HTMLDivElement>(null);
  const height = useRef(0);
  useEffect(() => {
    const element = dock.current;
    if (!showing || !element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => (height.current = element.offsetHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, [showing]);
  if (showing) {
    return (
      <div ref={dock} className="animate-call-dock-in relative z-20 mb-2 w-full px-1" data-voice-call-dock data-voice-call-flow>
        <LiveCall bot={bot} />
      </div>
    );
  }
  if (live && folded && side) {
    return (
      <div className="relative z-20 mb-2 flex justify-center px-3" data-voice-call-dock data-voice-call-reduced>
        <LiveCall bot={bot} />
        <CallReducedPill bot={bot} />
      </div>
    );
  }
  if (live && folded) return null;
  if (live) {
    return <div className="relative z-20 h-4" data-voice-call-dock />;
  }
  if (!flow || !motion.shown || height.current === 0) return null;
  // The call has ended: only the room it took folds away, an empty picture
  // of the bar (no controls, out of the accessibility tree).
  return (
    <div
      aria-hidden
      inert
      data-voice-call-dock-exit
      className="animate-call-dock-out pointer-events-none mx-auto mb-2 w-[min(420px,calc(100%-24px))] overflow-hidden rounded-full border border-hairline-weak bg-elevated"
      style={{ "--call-dock-h": `${height.current}px`, animationDuration: `${CALL_DOCK_EXIT_MS}ms` } as CSSProperties}
    />
  );
}
