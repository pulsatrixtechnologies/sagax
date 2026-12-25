// How a one-to-one call runs for a person and a bot: on the speech provider
// they chose (a computer, a speech server or a hosted voice), or on the
// realtime voice. One rule for every client: the web and the desktop apply
// it to their own settings, the server answers it in GET /voice/status
// (`call`), and the iPhone, iPad and car follow that answer.
import {
  isCatalogVoiceProvider,
  isVoiceSttProvider,
  type EffectiveVoiceChoice,
  type VoiceSttChoice,
  type VoiceSttProvider,
  type VoiceTtsProvider,
} from "./voice-providers.ts";

/** A call runs as an ordinary turn of the bot whose replies are spoken by a
 * speech source: xAI, OpenAI, ElevenLabs or a computer / speech server. Only
 * xAI's realtime voice listens in one session; the rest hears through the
 * call's transcription and speaks each reply (#6331). */
export type CallSpeechProvider = Exclude<VoiceTtsProvider, "auto">;

export type LocalCallRoute = { kind: "local"; tts: CallSpeechProvider; stt: Exclude<VoiceSttChoice, "auto">; canFallback: boolean; /** the server runs the full-duplex call path */ duplex: boolean };

export type CallVoiceRoute =
  | LocalCallRoute
  /** `backup`: the voice the person chose to take the call when the realtime voice refuses it (D-20261215-007) */
  | { kind: "realtime"; localUnavailable: boolean; backup?: LocalCallRoute };

/** The realtime call's refusals another voice can answer: its credentials
 * refused it (credits, a key) or it could not be reached. */
const BACKUP_TAKES = new Set(["realtime_key_refused", "realtime_unreachable", "realtime_not_configured", "spend_cap"]);

/** Whether the person's backup voice may take a call refused with this code. */
export function backupTakesCall(code: string | undefined): boolean {
  return code !== undefined && BACKUP_TAKES.has(code);
}

/** The voice-status fields a call route reads. Structural on purpose:
 * voice-mode.ts imports CallVoiceRoute from this file, so a type import of
 * VoiceModeStatus the other way is a cycle (the cycle guard counts it). */
type CallRouteStatus = {
  providers?: { tts: VoiceTtsProvider[]; stt: VoiceSttProvider[] };
  tts?: VoiceTtsProvider;
  stt?: VoiceSttProvider;
  realtime?: boolean;
  duplex?: boolean;
};

/** Keep the speech provider the person chose for this bot on the call: a
 * computer, a speech server or one of the hosted voices they have a key for
 * (#6331, D-20261130-012). A speech-only source keeps the separately
 * selected transcription provider. Null: no call can run. */
export function voiceCallRoute(
  status: CallRouteStatus,
  choice: Pick<EffectiveVoiceChoice, "tts" | "stt" | "ttsBackup" | "sttBackup">,
): CallVoiceRoute | null {
  const { tts, stt, ttsBackup, sttBackup } = choice;
  const offered = status.providers?.tts ?? [];
  const hearing = status.providers?.stt ?? [];
  if (tts !== "auto" && offered.includes(tts)) {
    // an OpenAI or ElevenLabs choice speaks with that provider and hears
    // with the selected or resolved transcription provider, xAI by default
    const ear = stt !== "auto" && hearing.includes(stt) ? stt : status.stt && hearing.includes(status.stt) ? status.stt : hearing[0];
    if (ear && hearing.includes(ear)) return { kind: "local", tts, stt: ear, canFallback: status.realtime === true, duplex: status.duplex === true };
  }
  // D-20261215-007: the backup speaks the call when the primary cannot, and
  // hears with its own backup, else itself when it hears too
  const backupEar = sttBackup && hearing.includes(sttBackup) ? sttBackup
    : ttsBackup && isVoiceSttProvider(ttsBackup) && hearing.includes(ttsBackup) ? ttsBackup
      : stt !== "auto" && hearing.includes(stt) ? stt : status.stt && hearing.includes(status.stt) ? status.stt : hearing[0];
  const backup: LocalCallRoute | undefined = ttsBackup && offered.includes(ttsBackup) && backupEar
    ? { kind: "local", tts: ttsBackup, stt: backupEar, canFallback: false, duplex: status.duplex === true }
    : undefined;
  // the server already names the backup first: the primary was refused lately (its credits)
  if (backup && (status.realtime !== true || status.tts === ttsBackup)) return backup;
  // the picked source that could not serve is named on the realtime call's pill (#6331)
  return status.realtime === true ? { kind: "realtime", localUnavailable: isCatalogVoiceProvider(tts), ...(backup ? { backup } : {}) } : null;
}
