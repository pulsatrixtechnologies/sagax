import { decodePreference } from "../../shared/settings-actions.ts";
import { VOICE_MODE_STORAGE_KEY } from "../../shared/voice-mode.ts";
import type { DeviceSettingsBroker } from "../device-settings.ts";
import { resolveMeetingTranscriber, type VoiceModeDeps, type VoiceSpeaker } from "../voice/voice-mode.ts";
import type { MeetingServiceDeps } from "./meeting-requests.ts";
import type { PersonLanguage } from "../people/person-words.ts";

export async function meetingVoiceTranscriber(
  { botId, threadId, principalId, speaker }: Parameters<MeetingServiceDeps["transcriber"]>[0],
  bot: { name: string } | null | undefined,
  voice: VoiceModeDeps,
  device: Pick<DeviceSettingsBroker, "ask">,
  /** The person's language, for a refusal they read. */
  language?: PersonLanguage,
) {
  if (!bot) return { error: "unknown bot" };
  // A solo app keeps its choice on the person's device. The bot reads it once per meeting.
  const setting = !voice.organization && principalId
    ? await device.ask(principalId, { op: "get", key: VOICE_MODE_STORAGE_KEY, botName: bot.name })
    : undefined;
  return resolveMeetingTranscriber(voice, {
    speaker: (speaker as VoiceSpeaker | null | undefined) ?? { principalId },
    target: { botId, botName: bot.name, threadId },
    ...(language ? { language } : {}),
    ...(setting?.status === "done" ? { preference: decodePreference(setting.value) } : {}),
  });
}
