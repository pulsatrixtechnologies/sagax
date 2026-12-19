import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { currentCall, endCall } from "@/lib/call";
import { dictationEngine } from "@/lib/composer-dictation";
import { noteVoiceModeUsed } from "@/lib/composer-voice";
import { desktopCapabilitiesNow } from "@/lib/desktop";
import { t } from "@/lib/i18n";
import { callVoiceRoute, refreshVoiceMode, useVoiceModeCheck } from "@/lib/voice-mode/api";
import { voiceSettingsForBot } from "@/lib/voice-mode/settings";
import { fadeDots, sampleCallDots } from "@/lib/voice-mode/wave-dots";
import { MOTION_MS, prefersReducedMotion } from "@/lib/motion";
import { voiceRoleAvailable } from "../../../shared/voice-providers";
import { useComposerDictation } from "../useComposerDictation";
import { mascotCallSnapshot, runMascotCallEvent } from "../floating-bots/mascot-call";
import { usePanelCall } from "../floating-bots/use-floating-call-ui";
import { voiceAccessActions, voiceAccessCardText, type VoiceAccessCard } from "../voice-mode/voice-access-card";
import { openProviderKeyDialog } from "../settings/ProviderKeys";
import type { DictationPhase } from "../useComposerDictation";
import type { QuickVoice, VoiceAction, VoiceHelp } from "./protocol";
import type { Session } from "./session-state";

type Failure = { message: string; actions?: VoiceHelp[]; keysUrl?: string };

function accessFailure(card: VoiceAccessCard): Failure {
  return { message: voiceAccessCardText(card).join(" "), actions: voiceAccessActions(card), keysUrl: card.keysUrl };
}

/** What a screen reader may say when dictation changes. Partials return null.
 * "" clears the live region as the mic starts, so the same phrase can be said again. */
function announcedDictation(was: DictationPhase, phase: DictationPhase, text: string | undefined, base: string): string | null {
  if (was === "idle" && phase !== "idle") return "";
  if (was === "idle" || phase !== "idle") return null;
  const kept = (text ?? "").trim();
  const start = base.trim();
  if (!kept || kept === start) return null;
  const added = start && kept.startsWith(start) ? kept.slice(start.length).trim() : kept;
  return added || null;
}

export function useQuickVoice(session: Session | null) {
  const id = session?.botId ?? "";
  const check = useVoiceModeCheck(id);
  const status = check.state === "ready" ? check.status : null;
  const { live, onCall, voiceSettings, callSettings, callPanel, callDeps, callableRef } = usePanelCall({});
  const settings = useMemo(() => voiceSettingsForBot(voiceSettings, id), [voiceSettings, id]);
  const available = Boolean(callVoiceRoute(status, id, voiceSettings));
  callableRef.current = { [id]: available };
  const engine = dictationEngine({
    native: desktopCapabilitiesNow().dictation.available && Boolean(window.ogb?.speechStart),
    xai: Boolean(status && voiceRoleAvailable(status.providers?.stt, settings.stt, status.available)),
  });
  const [error, setError] = useState<Failure>();
  const retryCheck = useRef(false);
  const [text, editText] = useState<string>();
  // The phrase a screen reader may say. Partials only update `text`. Computed
  // while rendering so the snapshot that leaves "recording" already carries it.
  const [finalPhrase, setFinalPhrase] = useState("");
  const draft = useRef("");
  const dict = useComposerDictation({ engine, botId: id, threadId: session?.threadId,
    text: "", readText: () => draft.current, editText });
  const [tracked, setTracked] = useState<{ phase: DictationPhase; text: string | undefined }>({ phase: dict.phase, text });
  if (tracked.phase !== dict.phase || tracked.text !== text) {
    const next = announcedDictation(tracked.phase, dict.phase, text, draft.current);
    setTracked({ phase: dict.phase, text });
    if (next !== null && next !== finalPhrase) setFinalPhrase(next);
  }
  const speaking = onCall === id && live?.botId === id ? live : null;
  const controls = speaking?.call;
  useEffect(() => controls?.retainForRetry?.(), [controls]);
  const [dots, setDots] = useState<number[]>();
  const phase = speaking?.state.phase;
  const muted = speaking?.state.muted;
  useEffect(() => {
    if (!controls || !phase || phase === "held" || phase === "connecting" || phase === "ended") {
      setDots(undefined);
      return;
    }
    const timer = window.setInterval(() => {
      const levels = sampleCallDots(controls.analysers, false, Boolean(muted));
      setDots(old => {
        const next = fadeDots(levels, old ?? null, prefersReducedMotion());
        return old?.every((value, i) => Math.abs(value - next[i]!) < 0.01) ? old : next;
      });
    }, MOTION_MS.instant);
    return () => clearInterval(timer);
  }, [controls, phase, muted]);

  const stopPending = useRef(false);
  useEffect(() => {
    if (stopPending.current && dict.phase === "recording") dict.stop();
  }, [dict.phase, dict.stop]);
  useEffect(() => {
    retryCheck.current = false;
    dict.cancel();
    dict.clearError();
    editText(undefined);
    setFinalPhrase("");
    setError(undefined);
  }, [id, session?.viewer]);

  const code = speaking?.noteCode;
  const lost = Boolean(speaking?.note && (code === "dropped_network" || code === "dropped_server" || code === "realtime_unreachable"));
  const retried = useRef(false);
  useEffect(() => {
    if (phase === "listening") retried.current = false;
    if (!lost || retried.current || !speaking) return;
    const timer = window.setTimeout(() => {
      retried.current = true;
      speaking.retry();
    }, 2500);
    return () => clearTimeout(timer);
  }, [lost, speaking, phase]);
  // endCall notifies a synchronous store. Commit the explanation in the
  // same update so the first snapshot without a call already carries it.
  useLayoutEffect(() => {
    if (!speaking || lost) return;
    const mic = code === "microphone" || (!speaking.realtime && speaking.note === t("voiceMode.micDenied"));
    const refused = speaking.refusal || code === "dropped_key" || code === "dropped_auth" || code === "realtime_key_refused" || code === "realtime_not_configured"
      || (speaking.realtime && speaking.note && speaking.noteRetry === false);
    if (mic || refused) {
      setError(mic ? { message: t("quickBar.mic"), actions: ["microphone"] }
        : speaking.refusal ? accessFailure(speaking.refusal)
        : { message: speaking.note || t("quickBar.account") });
      endCall(id);
    }
  }, [speaking, code, id, lost]);

  const call = useMemo(() => {
    if (!speaking) return;
    const provider = speaking.speech;
    const shown = { ...settings };
    delete shown.bots;
    if (provider) {
      shown.tts = provider;
      shown.voice = settings.voices[provider] ?? "";
    }
    // The quick panel needs neither the transcript nor the other bots' choices.
    const snapshot = mascotCallSnapshot({ ...speaking, transcript: [], heard: "", caption: "" }, callPanel, shown, callSettings);
    if (lost) {
      snapshot.note = t("quickBar.lost");
      snapshot.noteRetry = true;
    }
    return snapshot;
  }, [speaking, settings, callPanel, callSettings, lost]);
  const voice: QuickVoice = {
    offer: check.state !== "loading" && !(check.state === "error" && check.missing),
    engine: onCall ? null : engine, error: error?.message || dict.error || undefined,
    actions: error ? error.actions : dict.error === t("composer.dictation.permission") ? ["microphone"] : undefined,
    dictation: { phase: dict.phase, seconds: dict.seconds, levels: dict.levels, text, final: finalPhrase },
    call, dots,
  };

  useEffect(() => {
    if (!retryCheck.current || check.state === "loading") return;
    retryCheck.current = false;
    if (!currentCall()) handle({ kind: "call", botId: id, action: "start" }, () => {});
  }, [check]);

  function handle(action: VoiceAction, send: (text: string) => void, openProviders?: () => void) {
    if (!id || action.botId !== id || !session) return;
    if (action.kind === "voiceHelp") {
      if (!voice.actions?.includes(action.action)) return;
      if (action.action === "microphone") void window.ogb?.permAct?.("microphone");
      if (action.action === "add-key" && error?.keysUrl) void window.ogb?.openExternal?.(error.keysUrl);
      if (action.action === "open-connections") {
        openProviders?.();
        openProviderKeyDialog("xai");
      }
      if (action.action === "retry") {
        retryCheck.current = true;
        void refreshVoiceMode(id);
      }
      return;
    }
    if (action.kind === "dictate") {
      if (action.action === "start") {
        if (!engine || currentCall() || dict.phase !== "idle") return;
        draft.current = action.text ?? "";
        editText(undefined);
        setError(undefined);
        stopPending.current = false;
        noteVoiceModeUsed("dictation");
        void dict.start();
      } else if (action.action === "cancel") dict.cancel();
      else {
        stopPending.current = true;
        dict.stop();
      }
      return;
    }
    if (action.kind === "callText") {
      if (!speaking || currentCall() !== id || !action.text.trim()) return;
      if (speaking.realtime) {
        setError(speaking.call.sendText?.(action.text) ? undefined : { message: t("quickBar.lost") });
      } else send(action.text);
      return;
    }
    if (action.action === "start") {
      if (dict.phase !== "idle") return;
      if (!available) {
        const refusal = status?.refusal;
        setError(refusal ? accessFailure({ ...refusal, admin: Boolean(refusal.admin) })
          : check.state === "error" ? { message: t("voiceMode.checkFailed", { error: check.error }), actions: ["retry"] }
          : { message: t("quickBar.account") });
        void refreshVoiceMode(id);
        return;
      }
      dict.clearError();
      setError(undefined);
      noteVoiceModeUsed("conversation");
      try { localStorage.setItem("sagax.quickBar.bot." + session.viewer, id); } catch { /* storage unavailable */ }
    }
    runMascotCallEvent(id, action.action, action, callDeps(id));
  }
  return { voice, handle };
}
