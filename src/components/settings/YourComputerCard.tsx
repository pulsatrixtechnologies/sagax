// Settings > Bot > Bots' computer on a desktop whose server hands out no device bridge: the
// "Your computer" card (#2080 L3). With no bridge there are no device rows to
// draw here, so the card is short; it still carries the row that opens the
// Devices page, which holds the pairing and remote access for this computer
// whatever the bridge says (#6086). One card, so both branches of the Computer
// page show the same rows.
import type { ReactNode } from "react";
import { t } from "@/lib/i18n";
import { SettingsGroup } from "../SettingsPrimitives";
import { ComputerMacControlRow } from "./ComputerMacControlRow";
import { SubPageEntry } from "./sub-page-entry";

/** D-20261211-004: Permissions names it "This computer", lists the devices last
 * on the page (`devices` false) and adds its own rows. */
export function YourComputerCard({ title, devices = true, rows }: { title?: string; devices?: boolean; rows?: ReactNode } = {}) {
  return (
    <SettingsGroup title={title ?? t("computer.group.yours")} groupId="yourComputer">
      <ComputerMacControlRow />
      {devices && <SubPageEntry id="computer.devices" cardId="computer.devices" summary={t("settings.sub.devices.summary")} />}
      {rows}
    </SettingsGroup>
  );
}
