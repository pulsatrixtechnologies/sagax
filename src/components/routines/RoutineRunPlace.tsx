// Where this routine will run (D-20261207-056): the entry a turn would use
// now, and each skipped entry with its reason. The Runs on choice itself
// stays as it is. No computer name is shown when the routine runs as
// someone else, or when the viewer is not the routine's owner.
import { useEffect, useState, type ReactNode } from "react";
import { routineRunPlace, type RoutineBotComputer, type RoutinePlaceEntry } from "../../../shared/routine-run-place";
import { loadComputerStatus } from "@/lib/computer-recover";
import { useDesktopBridgeStatus } from "@/lib/desktop-bridge";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import type { ComputerOrderSkip } from "../../../shared/computer-order";
import { PanelRow } from "./PanelRows";

const REASON_KEY: Record<ComputerOrderSkip, LocaleKey> = {
  ask: "myDevices.access.askSkipped",
  offline: "routineRunPlace.offline",
  never: "routineRunPlace.never",
  unknown: "routineRunPlace.unknown",
  unavailable: "myDevices.cloud.offline",
};

function placeName(entry: RoutinePlaceEntry): string {
  if (entry.name) return entry.name;
  if (entry.place === "cloud") return t("myDevices.cloud");
  if (entry.place === "vm") return t("routineRunPlace.vm");
  if (entry.place === "off") return t("routineRunPlace.off");
  if (entry.token === "this_computer") return t("routines.runsOn.local");
  return t("routineRunPlace.computer");
}

export function RoutineRunPlace({ entries }: { entries: RoutinePlaceEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <ul data-routine-run-place="" className="m-0 flex list-none flex-col gap-1 p-0">
      {entries.map((entry) => (
        <li key={entry.token} data-routine-place="" {...(entry.used ? { "data-routine-place-used": "" } : {})} {...(entry.reason ? { "data-routine-place-reason": entry.reason } : {})} className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[12.5px] leading-5">
          <span data-routine-place-name="" className="min-w-0 truncate text-ink">{placeName(entry)}</span>
          {entry.used && <span data-routine-place-now="" className="text-ink-secondary">{t("routineRunPlace.used")}</span>}
          {entry.reason && <span data-routine-place-skip="" className="text-ink-tertiary">{t(REASON_KEY[entry.reason])}</span>}
        </li>
      ))}
    </ul>
  );
}

/** True when this viewer must not see computer names for the routine. */
export function routineHidesComputerNames(runAsId: string | null | undefined, viewerId: string | null | undefined): boolean {
  const actor = runAsId?.trim().toLowerCase();
  if (!actor) return false;
  const viewer = viewerId?.trim().toLowerCase();
  return !viewer || actor !== viewer;
}

/** Unknown until the peek answers: treat it as set up, so the row does not
 * flash "Not set up". A failed peek is not set up. Never starts or wakes. */
function useSandboxConfigured(enabled: boolean): boolean {
  const [configured, setConfigured] = useState(true);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    loadComputerStatus(controller.signal)
      .then((status) => { if (!controller.signal.aborted) setConfigured(status.configured === true); })
      .catch(() => { if (!controller.signal.aborted) setConfigured(false); });
    return () => controller.abort();
  }, [enabled]);
  return configured;
}

function RoutineRunPlaceLive({ runOn, botComputer, botOrder, hideNames, fallback, labeled = false }: {
  runOn?: string | null;
  botComputer?: RoutineBotComputer;
  botOrder?: readonly string[] | null;
  hideNames: boolean;
  fallback: ReactNode;
  /** The editor, when its Runs on choice is hidden: the list is its own row. */
  labeled?: boolean;
}) {
  const bridge = useDesktopBridgeStatus();
  const configured = useSandboxConfigured(bridge !== null);
  if (!bridge) return <>{fallback}</>;
  // A Local VM the bot lists counts only on a computer whose app registered one.
  // The status may carry no desktops list, as it may carry no devices (#7995).
  const vmDesktops = new Set((bridge.desktops ?? []).filter((desktop) => desktop.capabilities?.localVm).map((desktop) => desktop.id));
  const devices = (bridge.devices ?? []).flatMap((device) => device.kind === "computer" && device.access
    ? [{ key: device.key, name: device.name, online: device.online, access: device.access, localVm: device.desktopId !== null && vmDesktops.has(device.desktopId) }]
    : []);
  const entries = routineRunPlace({
    runOn,
    botComputer: botComputer ?? null,
    botOrder: botOrder ?? null,
    personOrder: bridge.order ?? null,
    devices,
    sandboxConfigured: configured,
    hideNames,
  });
  if (entries.length === 0) return <>{fallback}</>;
  const list = <RoutineRunPlace entries={entries} />;
  if (!labeled) return list;
  return <PanelRow data-routine-run-where="" label={t("routineEditor.runsOn")} below={list} />;
}

/** The configuration and profile rows. No bridge (a solo server, or not
 * loaded yet): `fallback`, the short label the row already had.
 * #7933 review: a viewer who is not the owner reads `serverPlace`, the place
 * the server resolved and returned with the routine (no device name in it):
 * a cloud-only bot shows Cloud to a teammate. With no server answer the row
 * stays short. */
export function RoutineRunPlaceSlot({ runOn, botComputer, botOrder, hideNames, canSeeComputers, fallback, entries, serverPlace }: {
  runOn?: string | null;
  botComputer?: RoutineBotComputer;
  /** The bot's own order: walked before the person's, as on a turn. */
  botOrder?: readonly string[] | null;
  hideNames: boolean;
  /** False when the viewer is not the owner: their computers are not this routine's. */
  canSeeComputers: boolean;
  fallback: ReactNode;
  /** Set by a test. Nothing is loaded. */
  entries?: RoutinePlaceEntry[];
  /** The place the server returned with the routine. A teammate reads it. */
  serverPlace?: RoutinePlaceEntry | null;
}) {
  if (entries) return <RoutineRunPlace entries={entries} />;
  if (!canSeeComputers) return <>{serverPlace ? <RoutineRunPlace entries={[serverPlace]} /> : fallback}</>;
  return <RoutineRunPlaceLive runOn={runOn} botComputer={botComputer} botOrder={botOrder} hideNames={hideNames} fallback={fallback} />;
}

/** Under the editor's Runs on choice, or as that row when the choice is hidden.
 * Nothing is added when there is no bridge, so a solo server stays as it is.
 * #7933 review: a viewer who is not the owner reads `serverPlace`, the place
 * the server resolved and returned with the routine (no device name in it). */
export function RoutineRunPlaceEditor({ runOn, botComputer, botOrder, hideNames, canSeeComputers, labeled, serverPlace }: {
  runOn?: string | null;
  botComputer?: RoutineBotComputer;
  botOrder?: readonly string[] | null;
  hideNames: boolean;
  canSeeComputers: boolean;
  labeled: boolean;
  /** The place the server returned with the routine. A teammate reads it. */
  serverPlace?: RoutinePlaceEntry | null;
}) {
  if (!canSeeComputers) return serverPlace ? <RoutineRunPlace entries={[serverPlace]} /> : null;
  return <RoutineRunPlaceLive runOn={runOn} botComputer={botComputer} botOrder={botOrder} hideNames={hideNames} fallback={null} labeled={labeled} />;
}
