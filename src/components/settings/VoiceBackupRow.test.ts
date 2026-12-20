// The backup row's own logic (D-20261215-007, mockup A): one choice for the
// voice and the transcription, written to the synced preference (#8130).
import { describe, expect, it } from "vitest";

import { backupChoice, backupNote, backupOptions, backupProviders } from "./VoiceBackupRow";
import type { PillOption } from "../SettingsPrimitives";

const OFFERED_TTS = ["xai", "openai", "elevenlabs", "computer"] as const;
const OFFERED_STT = ["openai", "computer"] as const;

describe("the backup row (mockup A)", () => {
  it("offers only the providers both roles serve, in the voice order", () => {
    expect(backupProviders(OFFERED_TTS, OFFERED_STT)).toEqual(["openai", "computer"]);
  });

  it("leads with the row's own no-choice option and keeps a picked provider that left the list", () => {
    const lead = { value: "none" as const, label: "None" };
    const options = backupOptions("system" as never, ["openai"], lead as PillOption<"none">);
    expect(options[0]).toEqual(lead);
    expect(options.some((option) => option.label.includes("Built-in Mac voices"))).toBe(true);
  });

  it("says when the backup takes over, that there is none, or that it does not answer", () => {
    expect(backupNote(undefined, ["computer"], "ElevenLabs")).toEqual({ text: "No backup: if ElevenLabs does not answer, nothing takes over.", error: false });
    expect(backupNote("computer", ["computer"], "ElevenLabs")).toEqual({ text: "Takes over right away if ElevenLabs does not answer.", error: false });
    expect(backupNote("computer", ["openai"], "ElevenLabs")).toEqual({ text: "This computer does not answer. Check it under Settings > Providers.", error: true });
  });

  it("writes one choice to both roles, and nothing for no choice", () => {
    expect(backupChoice("none")).toEqual({ ttsBackup: undefined, sttBackup: undefined });
    expect(backupChoice("inherit")).toEqual({ ttsBackup: undefined, sttBackup: undefined });
    expect(backupChoice("computer")).toEqual({ ttsBackup: "computer", sttBackup: "computer" });
    expect(backupChoice("elevenlabs")).toEqual({ ttsBackup: "elevenlabs", sttBackup: undefined });
  });
});