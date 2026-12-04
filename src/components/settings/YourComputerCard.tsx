// Settings > Computer on a desktop whose server hands out no device bridge: the
// "Your computer" card (#2080 L3). With no bridge there are no device rows to
// draw here, so the card is short; it still carries the row that opens the
// Devices page, which holds the pairing and remote access for this computer
// whatever the bridge says (#6086). One card, so both branches of the Computer
// page show the same rows.
import { t } from "@/lib/i18n";
import { SettingsGroup } from "../SettingsPrimitives";
import { ComputerMacControlRow } from "./ComputerMacControlRow";
import { SubPageEntry } from "./sub-page-entry";

export function YourComputerCard() {
  return (
    <SettingsGroup title={t("computer.group.yours")} groupId="yourComputer">
      <ComputerMacControlRow />
      <SubPageEntry id="computer.devices" cardId="computer.devices" summary={t("settings.sub.devices.summary")} />
    </SettingsGroup>
  );
}
