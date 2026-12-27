// My devices (2026-11-07, Grok "Manage devices"; a table group since 2026-11-17):
// every Sagax install of the person (desktop and iOS), this one first, as rows
// of the Computers table (ComputerTableRow): icon, name (a pencil renames the
// current one), type, "Online now" or "Last opened 5 hours ago", then for a
// computer what bots may do with it (Always allow, Ask every time, Never
// allow) and a "..." menu (Rename, Remove). A phone is listed for presence
// only. The same Mac under two names ("Mac.local" and "Mac.localdomain") is
// ONE row with its other names; an old name not seen for a while can be
// removed from the menu, never automatically (the server sends no hardware id,
// so the name, without .local and .localdomain, is the only match). A device
// not seen for 14 days is dimmed. The Computer menu and Settings > Computer
// read this same list (src/lib/desktop-bridge.ts).
// The Devices page (Settings > Computer > Devices, #6086) is the one place in
// Settings that shows it, and it folds the phones paired to this computer into
// the same rows: `paired` carries what each of those may do, so the page has
// one device list and not two, and so does a session a browser or an app holds
// on this server (`signedIn`, with Sign out in the row's menu). The rows that
// feed it are built once, in useMyDeviceRows.ts, for this page and for any
// other view of the person's devices. The Remote sessions page keeps the table
// rows.
import { useState, type ReactNode } from "react";
import { AppWindow, KeyRound, LogOut, Pencil, Smartphone, Monitor, Trash2 } from "lucide-react";

import { PROFILE_CARD_ROWS } from "@/components/profile-card";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { PageMenuItem, useProfileLook } from "@/components/content-page";
import { ComputerChangeError, removeComputer, renameComputer, rotateComputerKey, setComputerAccess, type DeviceAccess, type MyDevice } from "@/lib/desktop-bridge";
import { t } from "@/lib/i18n";
import { relativeTime } from "@/lib/memory";
import { FIELD } from "@/components/SettingsPrimitives";
import { cn } from "@/lib/cn";
import { ComputerTableRow } from "./ComputerTableRow";
import { CloudOrderRow, OrderDrop, OrderGrip, moveOrderToken, orderEntries, orderMenuItems, type OrderSlot } from "./computer-order-rows";
import { DeviceCardRow } from "./DeviceCardRow";
import { SwitchRow } from "../SettingsPrimitives";

const PLATFORM: Record<string, string> = { darwin: "macOS", win32: "Windows", linux: "Linux", ios: "iOS", ipados: "iPadOS" };

/** A row of the one list: one of the person's devices as the server lists
 * them, or (`session`) a browser or an app signed in to this server that no
 * listed device answers for, or an `application` the person authorized. */
export type DeviceListRow = Omit<MyDevice, "kind"> & { kind: MyDevice["kind"] | "session" | "application" };

/** The session a device holds on this server (#6086): its row carries how to
 * end it. Absent on the row of the session this window uses. */
export interface DeviceSession { onSignOut: () => void; busy?: boolean }

/** An on/off a person sets on one device of the list. */
export interface DeviceToggle { value: boolean; disabled?: boolean; onChange: (next: boolean) => void }

/** What the phone paired to this computer may do, and how to unpair it
 * (#6086). The row of the one list carries it: never a second device list. */
export interface PairedPhone {
  /** "Allow computer view": the full interactive screen from that phone. */
  view: DeviceToggle;
  /** "Allow browser control", only where the host offers it (Advanced). */
  browser: DeviceToggle | null;
  onRemove: () => void;
  /** A call is in flight: the switches wait, the row stays readable. */
  busy?: boolean;
}

/** A phone known twice: one of the person's devices (the server's list) and a
 * phone paired to this computer (the host's own list). The names of the same
 * phone agree once spaces and case are set aside. */
export function phoneIdentity(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

/** A phone paired to this computer, as one row of the list needs it. */
export interface PairedPhoneRow { id: string; name: string; lastSeenAt: number; online: boolean }

/** The key of the row a paired phone that the server does not list gets: its
 * own row of the same list, never a list of its own. */
export const pairedRowKey = (id: string): string => `paired:${id}`;

/** The row of a paired phone: an install the server knows keeps its row, and
 * one it does not know (a phone paired to this computer alone) gets a row of
 * the same list. Two phones with one name get two rows. */
function rowOfPhone(devices: readonly MyDevice[], paired: readonly PairedPhoneRow[]): Map<string, string> {
  const free = new Map<string, string[]>();
  for (const device of devices) {
    if (device.kind !== "phone") continue;
    const list = free.get(phoneIdentity(device.name)) ?? [];
    list.push(device.key);
    free.set(phoneIdentity(device.name), list);
  }
  const rows = new Map<string, string>();
  for (const phone of paired) {
    const taken = free.get(phoneIdentity(phone.name))?.shift();
    rows.set(phone.id, taken ?? pairedRowKey(phone.id));
  }
  return rows;
}

/** A phone paired to this computer that the server does not list, as a device
 * row: same rows, same names, one list (#6086). */
export function pairedOnlyDevices(
  devices: readonly MyDevice[],
  paired: readonly PairedPhoneRow[],
): MyDevice[] {
  const rows = rowOfPhone(devices, paired);
  return paired
    .filter((phone) => rows.get(phone.id) === pairedRowKey(phone.id))
    .map((phone) => ({
      key: pairedRowKey(phone.id),
      name: phone.name,
      kind: "phone" as const,
      platform: "",
      online: phone.online,
      lastSeenAt: phone.lastSeenAt,
      access: null,
      current: false,
      desktopId: null,
    }));
}

/** What a paired phone may do, by the key of the row it belongs to: the person's
 * own device of that name when there is one, else the row above (#6086). */
export function pairedOnRows(
  devices: readonly MyDevice[],
  paired: readonly PairedPhoneRow[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [phoneId, key] of rowOfPhone(devices, paired)) out[key] = phoneId;
  return out;
}

export const STALE_AFTER_MS = 14 * 86_400_000;

/** Not online and not seen for 14 days (a never-seen device is unknown, not stale). */
export function seenLongAgo(online: boolean, lastSeenAt: number, now = Date.now()): boolean {
  return !online && lastSeenAt > 0 && now - lastSeenAt > STALE_AFTER_MS;
}

export function deviceKind(device: DeviceListRow): string {
  if (device.kind === "session") return t("myDevices.session");
  if (device.kind === "application") return t("myDevices.application");
  return device.kind === "phone" ? PLATFORM[device.platform] ?? t("myDevices.phone") : t("myDevices.computer");
}

export function devicePresence(device: DeviceListRow, now = Date.now()): string {
  return device.online
    ? t("myDevices.onlineNow")
    : device.lastSeenAt > 0 ? t("myDevices.lastOpened", { when: relativeTime(device.lastSeenAt, now) }) : t("myDevices.neverOpened");
}

/** "Computer · Online now", "iOS · Last opened 5 hr ago". */
export function deviceLine(device: DeviceListRow, now = Date.now()): string {
  return `${deviceKind(device)} · ${devicePresence(device, now)}`;
}

/** A computer's name without the suffix a Mac gets from the network: "Studio-Mac.local" and "Studio-Mac.localdomain" are one machine. */
export function machineName(name: string): string {
  return name.trim().toLowerCase().replace(/\.(localdomain|local|lan|home)$/, "");
}

export interface DeviceGroup<Row extends DeviceListRow = MyDevice> { device: Row; aliases: Row[] }

/** One entry per machine: computers sharing a name (modulo .local and .localdomain) merge, the one to show being this
 * device, else the one online, else the most recent; the others are its aliases. Phones and tablets never merge. Nothing is removed. */
export function groupDevices<Row extends DeviceListRow = MyDevice>(devices: readonly Row[]): DeviceGroup<Row>[] {
  const groups = new Map<string, Row[]>();
  devices.forEach((device, index) => {
    const key = device.kind === "computer" ? `c:${machineName(device.name)}` : `d:${index}`;
    groups.set(key, [...(groups.get(key) ?? []), device]);
  });
  return [...groups.values()].map((members) => {
    const ranked = [...members].sort((a, b) => Number(b.current) - Number(a.current) || Number(b.online) - Number(a.online) || b.lastSeenAt - a.lastSeenAt);
    return { device: ranked[0]!, aliases: ranked.slice(1) };
  });
}

/** Two phones with one name read "iPhone 16 Pro" and "iPhone 16 Pro (2)": the first stays as it is, the next ones are numbered.
 * Two sessions with one label are numbered the same way; computers of one name are one machine (groupDevices). */
export function numberSameNames<Row extends DeviceListRow = MyDevice>(devices: readonly Row[]): Row[] {
  const seen = new Map<string, number>();
  return devices.map((device) => {
    if (device.kind === "computer") return device;
    const key = `${device.kind}:${device.name.trim().toLowerCase()}`;
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    return count > 1 ? { ...device, name: `${device.name} (${count})` } : device;
  });
}

function refusal(error: unknown): string {
  const code = error instanceof ComputerChangeError ? error.code : undefined;
  if (code === "computer_online") return t("computer.remove.online");
  if (code === "computer_rate") return t("computer.remove.rate");
  return t("computer.change.failed");
}

/** `card`: the compact row of the one device list; else a row of the Computers
 * table. `paired`: what a phone paired to this computer may do (Devices page,
 * #6086); the row carries it, beside the same name and presence line.
 * `signedIn`: the session this device holds on the server, ended from the
 * row's menu. */
export interface DeviceOrderMove extends OrderSlot {
  onMove: (token: string, to: number) => void;
}

export function DeviceRow({ device, aliases = [], card = false, paired, signedIn, orderMove }: {
  device: DeviceListRow;
  aliases?: readonly DeviceListRow[];
  card?: boolean;
  paired?: PairedPhone;
  signedIn?: DeviceSession;
  /** Set only where the person can reorder. Absent: today's row, no rank and no move. */
  orderMove?: DeviceOrderMove;
}) {
  const profile = useProfileLook();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(device.name);
  // the device (or one of its other names) the person is about to remove
  const [confirming, setConfirming] = useState<DeviceListRow | null>(null);
  // the connected computer whose bridge key the person is about to rotate (#8610)
  const [rotating, setRotating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // shown at once, the next status agrees
  const [access, setAccess] = useState<DeviceAccess | null>(device.access);
  const [name, setName] = useState(device.name);
  const computer = device.kind === "computer";
  const target = device.desktopId ?? device.name;
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try { await work(); setError(""); } catch (failure) { setError(refusal(failure)); } finally { setBusy(false); }
  };
  const save = () => run(async () => {
    const next = draft.trim();
    if (!next || next === name) { setEditing(false); return; }
    await renameComputer(target, next);
    setName(next);
    setEditing(false);
  });
  const choose = (next: DeviceAccess) => {
    const previous = access;
    setAccess(next);
    void run(async () => {
      try { await setComputerAccess(target, next); } catch (failure) { setAccess(previous); throw failure; }
    });
  };
  const thisDevice = <span className="shrink-0 text-[12px] text-ink-secondary" data-my-device-current="">{t("myDevices.thisDevice")}</span>;
  const grip = orderMove && !editing ? <OrderGrip {...orderMove} /> : null;
  const moves = (close: () => void) => orderMove ? orderMenuItems(orderMove, orderMove.onMove, close) : null;
  const pencil = (
    <button type="button" data-my-device-rename="" aria-label={t("computer.rename.aria", { name })} title={t("computer.rename")}
      onClick={() => { setDraft(name); setEditing(true); }}
      className={cn("rounded p-0.5 text-ink-secondary hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60", card && "opacity-0 focus-visible:opacity-100 group-hover/device:opacity-100 touch:opacity-100")}>
      <Pencil size={12} aria-hidden="true" />
    </button>
  );
  const canRename = card ? computer && device.desktopId !== null : device.current && computer && (!profile || device.desktopId !== null);
  const title = editing ? (
    <form className="flex min-w-0 flex-1 items-center gap-2" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <input autoFocus value={draft} maxLength={120} disabled={busy} aria-label={t("computer.rename.aria", { name })}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); setEditing(false); setDraft(name); } }}
        className={card ? cn(FIELD, "h-6 min-h-0 py-0 md:min-h-0") : "h-7 min-w-0 flex-1 rounded-md bg-control px-2 text-[13px] text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent/70"} />
      {!card && <button type="submit" disabled={busy || !draft.trim()} className="ui-button">{t("computer.rename.save")}</button>}
    </form>
  ) : (
    <div className="flex min-w-0 items-center gap-1.5">
      {grip}
      <span className="truncate text-[13px] font-medium leading-[18px] text-ink" data-my-device-name="" title={name}>{name}</span>
      {canRename && pencil}
      {!card && !profile && device.current && thisDevice}
    </div>
  );
  const others = aliases.map((alias) => `${alias.name} (${devicePresence(alias)})`).join(", ");
  const doomed = confirming ?? device;
  const removable = (candidate: DeviceListRow) => computer && candidate.kind === "computer";
  const deviceSubtitle = device.subtitle
    ? <span data-my-device-subtitle="">{device.subtitle}</span>
    : undefined;
  const aliasNote = others ? <span data-my-device-aliases="" title={others}>{t("remoteComputers.alsoSeenAs", { names: others })}</span> : undefined;
  const details = deviceSubtitle && aliasNote ? <>{deviceSubtitle} · {aliasNote}</> : deviceSubtitle ?? aliasNote;
  const subNote = profile && device.current ? <>{thisDevice}{details && <> · {details}</>}</> : details;
  const removeAliases = (close: () => void) => aliases.filter(removable).map((alias) => (
    <PageMenuItem key={alias.key} icon={Trash2} danger={card || profile} data-my-device-remove-alias="" aria-disabled={alias.online || undefined}
      title={alias.online ? t("computer.remove.online") : undefined}
      onClick={() => { if (alias.online) return; close(); setConfirming(alias); }}>{t("remoteComputers.removeAlias", { name: alias.name })}</PageMenuItem>
  ));
  // Rotate this computer's bridge key (#8610): its current key stops working
  // and the bridge disconnects; only a live registration can be rotated.
  const canRotate = computer && device.desktopId !== null;
  const rotate = (close: () => void) => (
    <PageMenuItem icon={KeyRound} danger={card || profile} data-my-device-rotate-key=""
      onClick={() => { close(); setRotating(true); }}>
      {t("computer.rotateKey")}
    </PageMenuItem>
  );
  const removeSelf = (close: () => void) => (
    <PageMenuItem icon={Trash2} danger={card || profile} data-my-device-remove="" aria-disabled={device.online || undefined}
      title={device.online ? t("computer.remove.online") : undefined}
      onClick={() => { if (device.online) return; close(); setConfirming(device); }}>{t("computer.remove")}</PageMenuItem>
  );
  // the row stays when the server lists this phone too: the item says what
  // ends (its pairing with this computer), not that the device goes
  const unpair = (close: () => void) => (
    <PageMenuItem icon={Trash2} danger={card || profile} data-my-device-unpair="" disabled={paired?.busy} onClick={() => { close(); paired?.onRemove(); }}>
      {t("remote.devices.unpair")}
    </PageMenuItem>
  );
  const signOut = (close: () => void) => (
    <PageMenuItem icon={LogOut} data-my-device-signout="" aria-disabled={signedIn?.busy || undefined}
      onClick={() => { if (signedIn?.busy) return; close(); signedIn?.onSignOut(); }}>
      {t("remote.serverPairing.signOut")}
    </PageMenuItem>
  );
  const icon = computer ? Monitor : device.kind === "session" || device.kind === "application" ? AppWindow : Smartphone;
  const below = (
    <>
      {paired && (
        // One label repeats on every paired phone, so each row names its own
        // phone: the switch answers to "Allow computer view Ada mobile".
        <div className="flex flex-col gap-2 py-1" data-my-device-paired="">
          <SwitchRow label={<>{t("remote.devices.allowView")}<span className="sr-only"> {name}</span></>}
            description={t("remote.devices.allowViewDetail")}
            checked={paired.view.value} disabled={paired.busy || paired.view.disabled}
            onChange={paired.view.onChange} />
          {paired.browser && (
            <SwitchRow label={<>{t("remote.devices.allowBrowser")}<span className="sr-only"> {name}</span></>}
              description={t("remote.devices.allowBrowserDetail")}
              checked={paired.browser.value} disabled={paired.busy || paired.browser.disabled}
              onChange={paired.browser.onChange} />
          )}
        </div>
      )}
      {orderMove && device.access === "ask" && <p data-computer-order-ask="" className="text-[12px] leading-4 text-ink-secondary">{t("myDevices.access.askSkipped")}</p>}
      {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
      <ConfirmDialog open={confirming !== null} tone="danger" title={t("computer.remove.title")} body={t("computer.remove.body", { name: confirming === null || confirming === device ? name : confirming.name })}
        confirmLabel={t("computer.remove")} pending={busy} onCancel={() => setConfirming(null)}
        onConfirm={() => void run(async () => { try { await removeComputer(doomed.desktopId ?? doomed.name); } finally { setConfirming(null); } })} />
      <ConfirmDialog open={rotating} tone="danger" title={t("computer.rotateKey.title")} body={t("computer.rotateKey.body", { name })}
        confirmLabel={t("computer.rotateKey")} pending={busy} onCancel={() => setRotating(false)}
        onConfirm={() => void run(async () => { try { await rotateComputerKey(device.desktopId ?? name); } finally { setRotating(false); } })} />
    </>
  );
  const rowData = { "data-my-device": device.kind, "data-current": device.current ? "" : undefined, ...(orderMove ? { "data-computer-order": orderMove.token } : {}) };
  const frame = (node: ReactNode) => orderMove ? <OrderDrop token={orderMove.token} index={orderMove.index} onMove={orderMove.onMove}>{node}</OrderDrop> : node;
  const dim = seenLongAgo(device.online, device.lastSeenAt);
  if (card) {
    // This device's access is set in "Execution on this computer", and it cannot be removed while it runs: its row has
    // no choice and no menu, unless an old name of this machine is left to remove (the menu then holds only those).
    const other = computer && !device.current && access !== null;
    const removableAliases = computer && aliases.some(removable);
    return frame(
      <DeviceCardRow kind="my-device" icon={icon} title={title} sub={subNote} line={deviceLine(device)} online={device.online} dim={dim}
        rowData={rowData} aside={device.current ? thisDevice : undefined}
        access={other && access ? { value: access, name, disabled: busy, onChange: choose } : undefined}
        menu={canRotate || other || removableAliases || paired || signedIn || orderMove ? { name, items: (close) => <>{moves(close)}{other && removeSelf(close)}{removeAliases(close)}{canRotate && rotate(close)}{paired && unpair(close)}{signedIn && signOut(close)}</> } : undefined}>
        {below}
      </DeviceCardRow>,
    );
  }
  return frame(
    <ComputerTableRow profile={profile} kind="my-device" icon={icon} title={title} sub={subNote}
      foldedTitle={[deviceLine(device), device.subtitle, others].filter(Boolean).join(" · ")} type={deviceKind(device)} presence={devicePresence(device)} folded={deviceLine(device)} online={device.online}
      dim={dim} rowData={rowData}
      access={computer && access ? { value: access, name, disabled: busy, onChange: choose } : undefined}
      menu={canRotate || computer && access || paired || signedIn || orderMove ? {
        name,
        items: (close) => <>
          {moves(close)}
          {device.desktopId && (
            <PageMenuItem icon={Pencil} onClick={() => { close(); setDraft(name); setEditing(true); }}>{t("computer.rename")}</PageMenuItem>
          )}
          {computer && access && removeSelf(close)}
          {removeAliases(close)}
          {canRotate && rotate(close)}
          {paired && unpair(close)}
          {signedIn && signOut(close)}
        </>,
      } : undefined}>
      {(!profile || paired || error || confirming || orderMove) && below}
    </ComputerTableRow>,
  );
}

/** The React key of a device row: changes when the server's name or access does. */
export const deviceRowKey = (device: DeviceListRow, aliases: readonly DeviceListRow[] = []) => `${device.key}:${device.access ?? ""}:${device.name}:${aliases.map((alias) => alias.key).join("+")}`;

/** Set on the full device list only. A page that shows one computer does not pass it. */
export interface DeviceOrderControls {
  saved: readonly string[] | null;
  onChange: (order: string[]) => void;
  cloudLine: string;
}

/** The person's devices as rows of one list, one per machine, this one first
 * (the order the server gives). `paired` keys what a phone paired to this
 * computer may do by that row's key, `signedIn` the session a device holds on
 * the server (the Devices page, #6086; rows from useMyDeviceRows.ts).
 * `order`, when set, numbers the computers and Cloud and saves only after a move. */
export function MyDevicesList({ devices, paired, signedIn, order }: {
  devices: readonly DeviceListRow[];
  paired?: Record<string, PairedPhone>;
  signedIn?: Record<string, DeviceSession>;
  order?: DeviceOrderControls;
}) {
  const profile = useProfileLook();
  const grouped = groupDevices(numberSameNames(devices));
  if (!order) {
    if (grouped.length === 0) return null;
    return (
      <div role="rowgroup" data-my-devices="" aria-label={t("myDevices.title")} className={profile ? PROFILE_CARD_ROWS : undefined}>
        {grouped.map((group) => (
          <DeviceRow card={!profile} key={deviceRowKey(group.device, group.aliases)} device={group.device} aliases={group.aliases}
            paired={paired?.[group.device.key]} signedIn={signedIn?.[group.device.key]} />
        ))}
      </div>
    );
  }
  const laid = orderEntries(grouped, order.saved);
  if (laid.rows.length === 0) return null;
  const onMove = (token: string, to: number) => order.onChange(moveOrderToken(laid.tokens, token, to));
  return (
    <div role="rowgroup" data-my-devices="" aria-label={t("myDevices.title")} className={profile ? PROFILE_CARD_ROWS : undefined}>
      {laid.rows.map((row) => row.kind === "cloud" ? (
        <CloudOrderRow key="cloud" line={order.cloudLine} slot={row.slot} onMove={onMove} />
      ) : (
        <DeviceRow card={!profile} key={deviceRowKey(row.group.device, row.group.aliases)} device={row.group.device} aliases={row.group.aliases}
          paired={paired?.[row.group.device.key]} signedIn={signedIn?.[row.group.device.key]}
          orderMove={row.kind === "group" ? { ...row.slot, onMove } : undefined} />
      ))}
    </div>
  );
}
