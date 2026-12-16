// The backup row (D-20261215-007, mockup A): one choice, tried right after
// the provider above when it does not answer, for the voice and the
// transcription alike. It writes the same synced voice preference (#8130:
// ttsBackup and sttBackup of `omb.voiceMode.v1`): no new setting, no new
// route. Offered: the one provider list (M-20261130-015), kept where both
// roles are served, this computer and a server included.
import { LoaderCircle } from "lucide-react";

import { t } from "@/lib/i18n";
import {
  isCatalogVoiceProvider,
  isVoiceSttProvider,
  isVoiceTtsProvider,
  type VoiceProviderId,
  type VoiceSttProvider,
  type VoiceTtsProvider,
} from "../../../shared/voice-providers";
import { DescribedRow, PillSelect, type PillOption } from "../SettingsPrimitives";
import { providerLabel } from "@/lib/voice-mode/provider-options";

/** What the row's control holds with no choice of its own: no backup (the
 * person) or follow my settings (a bot). */
export type BackupValue = "none" | "inherit" | VoiceProviderId;

/** The providers a backup can be: the one provider list in the voice order,
 * kept only where the voice and the transcription are both offered (one
 * choice serves both roles). */
export function backupProviders(offeredTts: readonly VoiceTtsProvider[], offeredStt: readonly VoiceSttProvider[]): VoiceProviderId[] {
  return offeredTts.filter((provider) => (offeredStt as readonly string[]).includes(provider));
}

/** The row's options: the lead (no backup / follow my settings), then the
 * providers, the picked one kept even when it is no longer offered (named
 * so, as every other role's list does). */
export function backupOptions<P extends BackupValue>(picked: P, offered: readonly VoiceProviderId[], lead: PillOption<P>): Array<PillOption<P>> {
  const options: Array<PillOption<P>> = [lead];
  for (const provider of offered) options.push({ value: provider as P, label: providerLabel(provider) });
  if (picked !== "none" && picked !== "inherit" && !offered.includes(picked)) {
    const name = providerLabel(picked);
    options.push({ value: picked as P, label: isCatalogVoiceProvider(picked)
      ? `${name} (${t("orgComputer.state.unavailable")})` : t("voiceProviders.noKey", { provider: name }) });
  }
  return options;
}

/** The grey line under the label: when the backup takes over, that there is
 * none, or (red) that the picked one does not answer and where to check. */
export function backupNote(backup: VoiceProviderId | undefined, offered: readonly VoiceProviderId[], primary: string): { text: string; error: boolean } {
  if (!backup) return { text: t("voiceProviders.backupNothing", { provider: primary }), error: false };
  if (!offered.includes(backup)) return { text: t("voiceProviders.backupUnreachable", { provider: providerLabel(backup) }), error: true };
  return { text: t("voiceProviders.backupTakes", { provider: primary }), error: false };
}

/** The row of Settings > Voice and of the bot's Voice card (mockup A): the
 * providers both roles offer, the grey line, the control at the right.
 * `view` is the effective (merged) choice for the grey line; `own` the bot's
 * own backup; `person` the person's, for "follow my settings". */
export function VoiceBackupRow({ botId, own, person, view, primary, offeredTts, offeredStt, onChange }: {
  botId?: string;
  own?: { ttsBackup?: VoiceTtsProvider };
  person?: VoiceTtsProvider;
  view: { ttsBackup?: VoiceTtsProvider; sttBackup?: VoiceSttProvider };
  /** the provider the voice starts with, named for the grey line */
  primary: string;
  offeredTts: readonly VoiceTtsProvider[];
  offeredStt: readonly VoiceSttProvider[];
  onChange: (next: BackupValue) => void;
}) {
  const value: BackupValue = botId ? own?.ttsBackup ?? "inherit" : view.ttsBackup ?? "none";
  const offered = backupProviders(offeredTts, offeredStt);
  const lead: PillOption<BackupValue> = botId
    ? { value: "inherit", label: person ? t("voiceProviders.inherit", { provider: providerLabel(person) }) : t("voiceProviders.backupInheritNone") }
    : { value: "none", label: t("voiceProviders.backupNone") };
  const note = backupNote(view.ttsBackup ?? view.sttBackup, offered, primary);
  return (
    <DescribedRow label={t("voiceProviders.backup")} help={t("voiceProviders.backupHelp")} rowId="voiceProviders.backup"
      description={note.error ? <span className="text-danger">{note.text}</span> : note.text}>
      <PillSelect<BackupValue>
        value={value}
        ariaLabel={t("voiceProviders.backup")}
        options={backupOptions(value, offered, lead)}
        onChange={onChange}
      />
    </DescribedRow>
  );
}

/** The row while the provider list is still being read: the menu waits and
 * the grey line says so (mockup A, loading). */
export function VoiceBackupLoadingRow() {
  return (
    <DescribedRow label={t("voiceProviders.backup")} rowId="voiceProviders.backup"
      description={<span className="inline-flex items-center gap-1.5"><LoaderCircle size={12} className="animate-spin" aria-hidden="true" />{t("voiceProviders.backupLoading")}</span>}>
      <PillSelect<BackupValue>
        value={undefined}
        placeholder="…"
        ariaLabel={t("voiceProviders.backup")}
        options={[{ value: "none", label: "…" }]}
        onChange={() => {}}
        disabled
      />
    </DescribedRow>
  );
}

/** The value the row writes back: undefined is no backup ("none"/"inherit"),
 * the rest a provider that may serve one or both roles. */
export function backupChoice(next: BackupValue): { ttsBackup?: VoiceTtsProvider; sttBackup?: VoiceSttProvider } {
  const backup = next === "none" || next === "inherit" ? undefined : next;
  return {
    ttsBackup: backup && isVoiceTtsProvider(backup) ? backup : undefined,
    sttBackup: backup && isVoiceSttProvider(backup) ? backup : undefined,
  };
}