// A Live call, or a listening (#4100), seen from elsewhere in the app: the
// green activity pill on the bot's sidebar row (#5982), a pill at the bottom of the
// sidebar while this window's call (or listening) runs in a chat that is not
// on screen, and an avatar-and-timer chip in the chat header when another
// bot is on the line. The call bar itself (LiveCallBar / VoiceModeBar) and the
// listening card (ListeningCard) live in their own chat. The listening
// variant is the same pill in the recording red, with Stop for its buttons.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Ear, Mic, MicOff, Phone, PhoneOff, Square } from "lucide-react";
import { t } from "@/lib/i18n";
import { motionChoice } from "@/lib/accessibility-preferences";
import { cn } from "@/lib/cn";
import { isMacPlatform } from "@/lib/keyboard-shortcuts";
import { activeChords } from "@/lib/layout-chords";
import { hangUpLiveCall, isLiveCallRunning, liveCallChord, setLiveMuted, useLiveMedia, type LiveMediaState } from "@/lib/live-call-media";
import { stopListening, useListening } from "@/lib/listening/listening-session";
import { useOnCall } from "@/lib/call";
import { formatCallTime } from "@/lib/voice-mode/call-labels";
import { useLiveCall } from "@/lib/voice-mode/live-call-store";
import { subscribeCallLevels } from "@/lib/voice-mode/call-levels";
import { mascotHex } from "@/lib/mascot";
import { BotAvatar } from "./Avatar";
import type { Bot } from "@/state/store";
import { useStoreSelector } from "@/state/store-selector";
import { setCallBarFolded, useCallBarFolded } from "@/lib/voice-mode/call-bar-fold";
import type { LiveCallState } from "../../shared/wire";

export type LivePillVariant = "call" | "listening";

/** Pure: whether a bot's row shows the live call mark — this window is
 * calling it (Live media or voice mode), or the harness reports a call on it. */
export function liveBadgeFor(
  botId: string,
  media: LiveMediaState,
  server: LiveCallState | null,
  voiceCallBotId: string | null = null,
): boolean {
  if (voiceCallBotId === botId) return true;
  if (media.botId === botId && isLiveCallRunning(media.phase)) return true;
  return Boolean(server && server.status !== "ended" && server.botId === botId);
}

/** When the call with this bot started, or null when it is not on a call. */
export function liveCallStartedAt(
  botId: string,
  media: LiveMediaState,
  server: LiveCallState | null,
  voice: { botId: string; startedAt: number } | null,
): number | null {
  if (voice && voice.botId === botId) return voice.startedAt;
  if (media.botId === botId && isLiveCallRunning(media.phase) && media.startedAt !== null) return media.startedAt;
  if (server && server.status !== "ended" && server.botId === botId) return server.startedAt;
  return null;
}

/** This window's call (or listening), when it runs in a chat that is not on
 * screen. The bot's `threadId` is the thread its chat shows, so another
 * thread of the same bot counts as elsewhere too. */
function useElsewhere(variant: LivePillVariant, currentBotId: string | null) {
  const media = useLiveMedia();
  const listening = useListening();
  const voice = useLiveCall();
  const onCall = useOnCall();
  // By slice (the thread of the voice call's bot, then the bot the pill names): the pill stays up for a whole call.
  const voiceThreadId = useStoreSelector((state) => (voice ? state.bots.find((b) => b.id === voice.botId)?.threadId : undefined) ?? "");
  const live = variant === "listening"
    ? (listening ? { botId: listening.botId, threadId: listening.threadId, startedAt: null as number | null } : null)
    : (isLiveCallRunning(media.phase) && media.threadId
      ? { botId: media.botId!, threadId: media.threadId, startedAt: media.startedAt }
      : (voice && onCall === voice.botId
        ? { botId: voice.botId, threadId: voice.threadId ?? voiceThreadId, startedAt: voice.startedAt }
        : null));
  const liveBotId = live?.botId;
  const bot: Bot | undefined = useStoreSelector((state) => (liveBotId ? state.bots.find((candidate) => candidate.id === liveBotId) : undefined));
  const onScreen = Boolean(bot && live && bot.id === currentBotId && bot.threadId === live.threadId);
  return { media, listening, bot: onScreen ? undefined : bot, threadId: live?.threadId || null, startedAt: live?.startedAt ?? null };
}

const TONE: Record<LivePillVariant, { border: string; text: string; dot: string }> = {
  call: { border: "border-success/40", text: "text-success", dot: "bg-success" },
  listening: { border: "border-danger/40", text: "text-danger", dot: "bg-danger" },
};

/** Four white activity dots for the sidebar row pill (#5982). */
function LiveActivityDots({ botId }: { botId: string }) {
  const dots = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const group = dots.current;
    if (!group) return;
    const systemMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let unsubscribe: (() => void) | undefined;
    const update = () => {
      unsubscribe?.();
      unsubscribe = undefined;
      group.style.removeProperty("--live-call-dot-stretch");
      if (systemMotion.matches || motionChoice.get() === "reduce") return;
      unsubscribe = subscribeCallLevels(botId, ({ bot, mic }) => {
        group.style.setProperty("--live-call-dot-stretch", String(1 + Math.max(bot, mic) * 0.6));
      });
    };
    update();
    systemMotion.addEventListener("change", update);
    const stopWatching = motionChoice.subscribe(update);
    return () => {
      unsubscribe?.();
      stopWatching();
      systemMotion.removeEventListener("change", update);
    };
  }, [botId]);

  return (
    <span ref={dots} className="live-call-dots flex shrink-0 items-center gap-[3px]" aria-hidden>
      {[0, 1, 2, 3].map((i) => (
        <span
          key={i}
          className="live-call-dot size-[3.5px] rounded-full bg-white/95"
          style={{ animationDelay: `${i * 120 - 360}ms` }}
        />
      ))}
    </span>
  );
}

function useTickingElapsed(startedAt: number | null, frozen = false): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (startedAt === null || frozen) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [startedAt, frozen]);
  if (startedAt === null) return "0:00";
  return formatCallTime(now - startedAt);
}

/** The green fully-rounded pill on a bot's sidebar row while a call with
 * that bot is live: four white activity dots, then the elapsed time. */
export function LiveCallRowPill({
  botId,
  forceStartedAt,
}: {
  botId: string;
  /** gallery / tests: freeze the clock start */
  forceStartedAt?: number;
}) {
  const liveCall = useStoreSelector((state) => state.liveCall);
  const ownerName = useStoreSelector((state) => state.bots?.find((item) => item.id === botId)?.name ?? "");
  const media = useLiveMedia();
  const voice = useLiveCall();
  const onCall = useOnCall();
  const voiceRef = voice && onCall === voice.botId ? { botId: voice.botId, startedAt: voice.startedAt } : null;
  const live = liveBadgeFor(botId, media, liveCall, onCall);
  const started = forceStartedAt ?? liveCallStartedAt(botId, media, liveCall, voiceRef);
  const time = useTickingElapsed(live || forceStartedAt !== undefined ? started : null, forceStartedAt !== undefined);
  if (!live && forceStartedAt === undefined) return null;
  const label = t("call.visual.withTime", { name: ownerName, time });
  // A span, not a button: the sidebar row is already role=button, and its
  // own click opens this call. A button here would nest inside that row.
  return (
    <span
      data-live-row-pill=""
      title={label}
      className="ml-auto flex shrink-0 items-center gap-1.5 rounded-full bg-success px-2 py-[3px] text-[11px] font-medium tabular-nums text-white"
    >
      <LiveActivityDots botId={botId} />
      <span data-live-row-time="">{time}</span>
    </span>
  );
}

/** The in-conversation call, reduced: a dark pill with the mascot and the
 * timer. Pressing it opens the call bar again. */
export function CallReducedPill({ bot, forceTime }: { bot: Bot; forceTime?: string }) {
  const folded = useCallBarFolded();
  const onCall = useOnCall() === bot.id;
  const liveCall = useStoreSelector((state) => state.liveCall);
  const media = useLiveMedia();
  const voice = useLiveCall();
  const voiceRef = voice && onCall && voice.botId === bot.id ? { botId: voice.botId, startedAt: voice.startedAt } : null;
  const started = liveCallStartedAt(bot.id, media, liveCall, voiceRef);
  const ticking = useTickingElapsed(onCall && forceTime === undefined ? started : null, forceTime !== undefined);
  const time = forceTime ?? ticking;
  if (!onCall || !folded) return null;
  const label = t("call.visual.withTime", { name: bot.name, time });
  return (
    <button
      type="button"
      data-call-reduced=""
      onClick={() => setCallBarFolded(false)}
      aria-label={label}
      title={t("voiceMode.expand")}
      className="flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-hairline bg-elevated py-1 pl-1 pr-3 text-[13px] font-medium tabular-nums text-ink"
    >
      <span data-call-reduced-mascot="" className="flex size-8 items-center justify-center overflow-hidden rounded-full">
        <BotAvatar bot={bot} size={32} animated={false} forward={false} trackPointer={false} />
      </span>
      <span data-call-reduced-time="">{time}</span>
    </button>
  );
}

/** Bottom of the sidebar while this window is on a Live call, or listens,
 * with another chat open. */
export function LiveCallPill({ onOpen, currentBotId, iconOnly = false, variant = "call" }: {
  /** open the call's chat (its bot and thread) */
  onOpen: (botId: string, threadId: string) => void;
  currentBotId: string | null;
  /** the icons-only sidebar: a column of round buttons instead of a line */
  iconOnly?: boolean;
  variant?: LivePillVariant;
}) {
  const { media, listening, bot, threadId } = useElsewhere(variant, currentBotId);
  if (!bot || !threadId) return null;
  const tone = TONE[variant];
  const round = "flex shrink-0 items-center justify-center rounded-full p-1.5";
  let title: string;
  let back: string;
  let label: ReactNode;
  let icon: ReactNode;
  let actions: ReactNode;
  if (variant === "listening") {
    title = t("listening.pill", { name: bot.name });
    back = t("listening.back");
    // one sentence cut as one string, like the call pill: the state word
    // leads, so a long name is what gives way, never "Listening"
    label = <span className="truncate">{title}</span>;
    icon = <Ear className="size-4" aria-hidden />;
    actions = (
      <button
        type="button"
        data-listening-pill-stop=""
        disabled={listening?.phase === "stopping"}
        aria-label={t("listening.stop")}
        title={t("listening.stop")}
        onClick={() => void stopListening()}
        className={cn(round, "bg-danger text-white hover:brightness-110 disabled:opacity-60")}
      >
        <Square className="size-3 fill-current" aria-hidden />
      </button>
    );
  } else {
    title = t("call.live.pill", { name: bot.name });
    back = t("call.live.back");
    label = <span className="truncate">{title}</span>;
    icon = <Phone className="size-4" />;
    const isMac = isMacPlatform();
    const muteLabel = media.muted ? t("call.live.unmute") : t("call.live.mute");
    // no Mute chord in a layout whose Cmd/Ctrl+Shift+M opens Connections (#8697)
    const muteChord = activeChords() !== "grok" ? liveCallChord("mute", isMac) : null;
    const hangUpChord = liveCallChord("hangUp", isMac);
    actions = (
      <>
        <button
          type="button"
          aria-label={muteLabel}
          aria-pressed={media.muted}
          aria-keyshortcuts={muteChord?.aria}
          title={muteChord ? `${muteLabel} (${muteChord.text})` : muteLabel}
          onClick={() => setLiveMuted(!media.muted)}
          className={cn(round, media.muted ? "bg-raised text-ink" : "text-ink-secondary hover:text-ink")}
        >
          {media.muted ? <MicOff className="size-3.5" /> : <Mic className="size-3.5" />}
        </button>
        <button
          type="button"
          disabled={media.phase === "ending"}
          aria-label={t("call.live.hangUp")}
          aria-keyshortcuts={hangUpChord.aria}
          title={`${t("call.live.hangUp")} (${hangUpChord.text})`}
          onClick={() => void hangUpLiveCall()}
          className={cn(round, "bg-danger text-white hover:brightness-110 disabled:opacity-60")}
        >
          <PhoneOff className="size-3.5" />
        </button>
      </>
    );
  }
  if (iconOnly) {
    return (
      <div data-live-pill={variant} className={cn("mx-2 mb-2 flex flex-col items-center gap-1 rounded-xl border bg-panel py-1.5", tone.border)}>
        <button
          type="button"
          aria-label={title}
          title={back}
          onClick={() => onOpen(bot.id, threadId)}
          className={cn(round, "relative hover:bg-raised", tone.text)}
        >
          {icon}
          <span className={cn("absolute right-0.5 top-0.5 size-1.5 animate-pulse rounded-full", tone.dot)} aria-hidden />
        </button>
        {actions}
      </div>
    );
  }
  return (
    <div data-live-pill={variant} className={cn("mx-2 mb-2 flex items-center gap-1 rounded-xl border bg-panel px-2 py-1.5 text-[12.5px] text-ink", tone.border)}>
      <button type="button" onClick={() => onOpen(bot.id, threadId)} title={back} className="flex min-w-0 flex-1 items-center gap-2 text-left">
        <span className={cn("size-2 shrink-0 animate-pulse rounded-full", tone.dot)} aria-hidden />
        {label}
      </button>
      {actions}
    </div>
  );
}

/** Tint the floating header pill with a dark wash of the calling bot's colour. */
export function callChipTintStyle(color: string | undefined): CSSProperties {
  const hex = mascotHex(color ?? "green");
  return {
    backgroundColor: `color-mix(in srgb, ${hex} 38%, #0b0f14)`,
    borderColor: `color-mix(in srgb, ${hex} 55%, transparent)`,
    color: "#fff",
  };
}

/** Return to another bot's call from the chat header. The tinted chip pairs
 * the calling bot's avatar with the elapsed time. */
type ChipProps = {
  currentBotId: string;
  onOpen: (botId: string, threadId: string) => void;
  variant?: LivePillVariant;
  /** gallery / tests: freeze the clock start */
  forceStartedAt?: number;
};

export function LiveCallChip(props: ChipProps) {
  return useLiveCallChip(props);
}

/** Keep both chips in one movable slot. A fragment alone is truthy even
 * when neither chip has a destination. */
export function HeaderCallChips({ currentBotId, onOpen, wrap }: Pick<ChipProps, "currentBotId" | "onOpen"> & {
  wrap: (chips: ReactNode, narrowOnly: boolean) => ReactNode;
}) {
  const listening = useLiveCallChip({ currentBotId, onOpen, variant: "listening" });
  const call = useLiveCallChip({ currentBotId, onOpen });
  return wrap(call && listening ? <>{listening}{call}</> : call ?? listening, !call);
}

function useLiveCallChip({ currentBotId, onOpen, variant = "call", forceStartedAt }: ChipProps) {
  const { bot, threadId, startedAt } = useElsewhere(variant, currentBotId);
  const time = useTickingElapsed(forceStartedAt ?? startedAt, forceStartedAt !== undefined);
  if (!bot || !threadId) return null;
  if (variant === "listening") {
    const tone = TONE.listening;
    return (
      <button
        type="button"
        data-live-chip={variant}
        onClick={() => onOpen(bot.id, threadId)}
        title={t("listening.pill", { name: bot.name })}
        className={cn("flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] text-ink hover:bg-raised md:hidden", tone.border)}
      >
        <span className={cn("size-2 animate-pulse rounded-full", tone.dot)} aria-hidden />
        {t("listening.back")}
      </button>
    );
  }
  return (
    <button
      type="button"
      data-live-chip="call"
      onClick={() => onOpen(bot.id, threadId)}
      title={t("call.live.back")}
      aria-label={t("call.live.pill", { name: bot.name })}
      style={callChipTintStyle(bot.color)}
      className="flex shrink-0 items-center gap-2 rounded-full border px-2.5 py-1 text-[12.5px] font-medium tabular-nums shadow-sm hover:brightness-110"
    >
      <BotAvatar bot={bot} size={20} animated={false} forward={false} trackPointer={false} />
      <span data-live-chip-time="">{time}</span>
    </button>
  );
}
