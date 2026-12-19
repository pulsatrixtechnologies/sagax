// Settings > Computer > Your computer, on an organization server (0.5.6:
// The reference design's Computer page). Each bot's Works on decides (Auto and
// Cloud: the person's server environment; Local VM and This computer: their
// own computer through this desktop app); here, rows of the "Your computer"
// group: its execution access, which destinations bots may reach
// through it (with whether it is connected), the row that opens the Devices
// page (the person's devices, the pairing and remote access, #6086), and,
// behind a discreet link, what bots recently did there (#555)
// (src/lib/desktop-bridge.ts, server/desktop/desktop-bridge.ts).
import { useEffect, useState } from "react";
import { Link2 } from "lucide-react";

import { activeLocale, t } from "@/lib/i18n";
import { myDevices, setComputerAccess, readWorkplace, useDesktopBridgeStatus, writeWorkplace, type DesktopBridgeActivity, type DesktopBridgeStatus, type MyDevice } from "@/lib/desktop-bridge";
import { DEFAULT_BOT_WORKPLACE, type BotWorkplace } from "../../../shared/bot-workplace";
import { DescribedRow, PillSelect, Switch } from "../SettingsPrimitives";
import { DevicesSettings } from "./DevicesSettings";
import { openThread } from "@/state/store";
import { useStoreDispatch, useStoreGetter } from "@/state/store-selector";
import { useShowThreads } from "@/lib/thread-preferences";

function when(ms: number): string {
  return new Intl.DateTimeFormat(activeLocale(), { dateStyle: "short", timeStyle: "short" }).format(new Date(ms));
}

export function activityLine(entry: DesktopBridgeActivity): string {
  // a connection's detail is the platform and host name: never shown
  const what = entry.kind === "connect" ? t("botWorkplace.activity.connected") : entry.detail;
  return `${what} · ${activityWhere(entry.target)}${entry.ok ? "" : ` · ${t("botWorkplace.activity.failed")}`}`;
}

/** One group of the journal (#8611): a computer of the person's, or, for the
 * rows that name none, a destination. */
export interface ActivityGroup {
  key: string;
  /** the desktop id when the group is one of the person's computers */
  computer?: string;
  /** the destination when the group holds rows with no computer */
  target?: string;
  entries: DesktopBridgeActivity[];
}

/** The audit rows per computer (#8611): the person's computers in their own
 * order first, then the rows that name none by destination, then any computer
 * the device list no longer knows. */
export function activityGroups(activity: DesktopBridgeActivity[], devices: MyDevice[]): ActivityGroup[] {
  const groups: ActivityGroup[] = [];
  const take = (key: string, patch: Omit<ActivityGroup, "key" | "entries">, matches: (entry: DesktopBridgeActivity) => boolean) => {
    const entries = activity.filter(matches);
    if (entries.length) groups.push({ key, ...patch, entries });
  };
  for (const device of devices) {
    if (device.kind !== "computer" || !device.desktopId) continue;
    const id = device.desktopId;
    take(`computer:${id}`, { computer: id }, (entry) => entry.computer === id);
  }
  for (const target of ["user-desktop", "user-sandbox", "direct"]) {
    take(`target:${target}`, { target }, (entry) => !entry.computer && entry.target === target);
  }
  const known = new Set(devices.filter((device) => device.desktopId).map((device) => device.desktopId));
  for (const id of new Set(activity.map((entry) => entry.computer).filter((computer): computer is string => computer !== undefined && !known.has(computer)))) {
    take(`computer:${id}`, { computer: id }, (entry) => entry.computer === id);
  }
  return groups;
}

function activityWhere(target: string): string {
  return target === "user-desktop" ? t("botWorkplace.activity.computer") : target === "user-sandbox" ? t("botWorkplace.activity.server") : t("botWorkplace.activity.direct");
}

/** The command a row ran, and whether it failed (the group heading already
 * says which computer). */
export function activityWhat(entry: DesktopBridgeActivity): string {
  // a connection's detail is the platform and host name: never shown
  const what = entry.kind === "connect" ? t("botWorkplace.activity.connected") : entry.detail;
  return `${what}${entry.ok ? "" : ` · ${t("botWorkplace.activity.failed")}`}`;
}

/** The row's turn (#8611): opens the conversation the action came from. */
function TurnLink({ botId, threadId }: { botId: string; threadId: string }) {
  const dispatch = useStoreDispatch();
  const getState = useStoreGetter();
  const showThreads = useShowThreads();
  return (
    <button type="button" data-activity-turn="" onClick={() => openThread(dispatch, { botId, threadId }, getState(), showThreads)}
      className="text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70">
      {t("botWorkplace.activity.openTurn")}
    </button>
  );
}

/** This computer's execution access (always, ask, never): this card's first
 * row, and the Dots profile card's "this computer" row (lot D5c). */
export function ComputerAccessRow({ status }: { status: DesktopBridgeStatus }) {
  const [savingAccess, setSavingAccess] = useState(false);
  const [accessError, setAccessError] = useState(false);
  const current = myDevices(status).find((device) => device.kind === "computer" && device.current);
  if (!current?.access) return null;
  return (
    <DescribedRow label={t("botWorkplace.execution")} description={t("botWorkplace.executionHint")} help={t("botWorkplace.executionHelp")} keywords={t("botWorkplace.executionKeywords")} rowId="execution"
      below={accessError && <span role="alert" className="text-danger">{t("computer.change.failed")}</span>}>
      <PillSelect value={current.access} disabled={savingAccess} ariaLabel={t("botWorkplace.execution")}
        options={[
          { value: "always", label: t("myDevices.access.always") },
          { value: "ask", label: t("myDevices.access.ask") },
          { value: "never", label: t("myDevices.access.never") },
        ]}
        onChange={async (access) => {
          setSavingAccess(true);
          setAccessError(false);
          try { await setComputerAccess(current.desktopId ?? current.name, access); }
          catch { setAccessError(true); }
          finally { setSavingAccess(false); }
        }} />
    </DescribedRow>
  );
}

export function BotWorkplaceSettings({ status: given }: { status?: DesktopBridgeStatus } = {}) {
  const polled = useDesktopBridgeStatus(15_000);
  const status = given ?? polled;
  const [showActivity, setShowActivity] = useState(false);
  const [workplace, setWorkplace] = useState<BotWorkplace>(() => {
    if (given?.workplace) return given.workplace;
    try { return readWorkplace(); } catch { return { ...DEFAULT_BOT_WORKPLACE }; }
  });
  useEffect(() => { if (status?.workplace) setWorkplace(status.workplace); }, [status?.workplace?.network, status?.workplace?.networkDevice]);
  if (!status) return null;
  const change = (next: Partial<BotWorkplace>) => {
    const value = { ...workplace, ...next };
    setWorkplace(value);
    writeWorkplace(value);
  };
  const devices = myDevices(status);
  const groups = activityGroups(status.activity ?? [], devices);
  const nameOf = (group: ActivityGroup) => group.computer
    ? devices.find((device) => device.desktopId === group.computer)?.name ?? t("botWorkplace.activity.computer")
    : activityWhere(group.target ?? "direct");
  const current = devices.find((device) => device.kind === "computer" && device.current);
  const routingHere = workplace.network !== "off" && (workplace.networkDevice
    ? workplace.networkDevice === current?.key
    : status.networkDesktopId === undefined || status.networkDesktopId === current?.desktopId);
  return (
    <div data-settings-card="organization.botWorkplace" data-desktop-connected={status.connected ? "yes" : "no"}>
      <ComputerAccessRow status={status} />
      <DescribedRow
        label={t("botWorkplace.routeTraffic")}
        icon={<Link2 size={14} />}
        description={<>{t(workplace.network === "lan" ? "botWorkplace.network.lan" : "botWorkplace.routeTrafficHint")} {status.routedThisSession !== undefined && t("botWorkplace.routed", { count: status.routedThisSession })}</>}
        rowId="network"
      >
        <Switch checked={routingHere} disabled={!current} aria-label={t("botWorkplace.routeTraffic")}
          onClick={() => change({ network: routingHere ? "off" : "all", networkDevice: current?.key })} />
      </DescribedRow>
      {groups.length > 0 && (
        <div className="flex flex-col gap-1 px-3.5 pb-2 pt-1" data-bot-activity={showActivity ? "open" : "closed"} aria-label={t("botWorkplace.activity")}>
          <button type="button" aria-expanded={showActivity} onClick={() => setShowActivity((open) => !open)}
            className="min-h-[44px] self-start rounded-md text-[12px] text-ink-secondary hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 md:min-h-0">
            {showActivity ? t("botWorkplace.activity.hide") : t("botWorkplace.activity.show")}
          </button>
          {showActivity && groups.map((group) => (
            <div key={group.key} className="flex flex-col gap-0.5 text-[12px]" data-activity-computer={group.computer ?? group.target} aria-label={nameOf(group)}>
              <div className="pt-1 font-medium text-ink-secondary">{nameOf(group)}</div>
              <ul className="flex flex-col gap-0.5">
                {group.entries.slice(0, 10).map((entry, index) => (
                  <li key={`${entry.at}-${index}`} className={entry.ok ? "text-ink" : "text-danger"}>
                    <span className="text-ink-secondary">{when(entry.at)}</span> {activityWhat(entry)}
                    {entry.botId && entry.threadId && <> <TurnLink botId={entry.botId} threadId={entry.threadId} /></>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Settings > Computer (#5029, then #6086): the device list is no longer drawn
 * here, it is the one list of the Devices page, with the pairing and remote
 * access beside it. This page keeps the row that opens it. */
export function DevicesPageEntry() {
  return (
    // M-20261208-054: as the reference, the devices are listed on this page, not one page further.
    <DevicesSettings listOnly />
  );
}
