import type { AppState, Bot } from "@/state/store";
import { t } from "./i18n";
import { boatCapableEngine } from "./remote-desktop";

export function routineCloudReady(state: Pick<AppState, "config" | "instances">, bots: readonly Bot[], botIds: readonly string[]) {
  return Boolean(state.config?.box?.configured && botIds.length > 0 && botIds.every(id =>
    boatCapableEngine(state.instances, bots.find(bot => bot.id === id)?.modelSelection.instanceId)?.snapshot.state === "available",
  ));
}

export function routineDestinationOptions(cloudReady: boolean, hasAttachments: boolean) {
  return [
    { value: "maus", label: t("routineCalendar.botSetup") },
    { value: "cloud", label: t("routineCalendar.boatAgent"), disabled: !cloudReady || hasAttachments },
  ] as const;
}
