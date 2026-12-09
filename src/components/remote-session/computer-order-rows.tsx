// The person's preference order on My computers (D-20261207-056).
// A row moves only when the person drags it or chooses Move up or Move down.
// Showing a rank before that does not write an order. The Cloud row reads
// status with a peek and never starts the computer.
import { useEffect, useState, type DragEvent, type ReactNode } from "react";
import { ChevronDown, ChevronUp, Cloud, GripVertical } from "lucide-react";

import { PageMenuItem, useProfileLook } from "@/components/content-page";
import { t } from "@/lib/i18n";
import { loadComputerStatus, type ComputerStatusView } from "@/lib/computer-recover";
import { CLOUD_TOKEN, computerToken, expandPersonOrder } from "../../../shared/computer-order";
import { ComputerTableRow } from "./ComputerTableRow";
import { DeviceCardRow } from "./DeviceCardRow";

export interface OrderSlot {
  token: string;
  index: number;
  count: number;
}

export interface OrderGroup {
  device: { key: string; kind: string };
  aliases: readonly { key: string }[];
}

export type OrderRow<G> =
  | { kind: "group"; group: G; slot: OrderSlot }
  | { kind: "cloud"; slot: OrderSlot }
  | { kind: "rest"; group: G };

/** One token per machine, then Cloud, in the order the page draws.
 * An alias of the same machine does not take a second place. */
export function orderEntries<G extends OrderGroup>(groups: readonly G[], saved: readonly string[] | null): { tokens: string[]; rows: OrderRow<G>[] } {
  const computers = groups.filter((group) => group.device.kind === "computer");
  const rest = groups.filter((group) => group.device.kind !== "computer");
  const byKey = new Map<string, G>();
  for (const group of computers) {
    byKey.set(group.device.key, group);
    for (const alias of group.aliases) byKey.set(alias.key, group);
  }
  const collapsed: string[] = [];
  const placed: Array<{ kind: "group"; group: G } | { kind: "cloud" }> = [];
  const seen = new Set<G>();
  for (const token of expandPersonOrder(saved, computers.flatMap((group) => [group.device, ...group.aliases]))) {
    if (token === CLOUD_TOKEN) {
      collapsed.push(CLOUD_TOKEN);
      placed.push({ kind: "cloud" });
      continue;
    }
    const group = byKey.get(token.slice("computer:".length));
    if (!group || seen.has(group)) continue;
    seen.add(group);
    collapsed.push(computerToken(group.device.key));
    placed.push({ kind: "group", group });
  }
  const count = collapsed.length;
  const rows: OrderRow<G>[] = placed.map((row, index) => {
    const slot = { token: collapsed[index]!, index, count };
    return row.kind === "cloud" ? { kind: "cloud", slot } : { kind: "group", group: row.group, slot };
  });
  return { tokens: collapsed, rows: [...rows, ...rest.map((group) => ({ kind: "rest" as const, group }))] };
}

/** Move `token` to index `to` in the list the page is editing. */
export function moveOrderToken(tokens: readonly string[], token: string, to: number): string[] {
  const from = tokens.indexOf(token);
  if (from < 0) return [...tokens];
  const next = tokens.filter((item) => item !== token);
  const dest = Math.max(0, Math.min(to, next.length));
  if (dest === from) return [...tokens];
  next.splice(dest, 0, token);
  return next;
}

/** What the Cloud row says. A missing status is asleep until the peek answers. */
export function cloudOrderLine(status: Pick<ComputerStatusView, "configured" | "state"> | null): string {
  if (!status?.configured) return t("myDevices.cloud.offline");
  const state = status.state.toLowerCase();
  if (state === "running" || state === "ready" || state === "idle") return t("myDevices.cloud.ready");
  if (state === "missing" || state === "off") return t("myDevices.cloud.offline");
  return t("myDevices.cloud.asleep");
}

/** GET /api/computer/status only. Never a start, an update or a reset. */
export function useCloudPeek(enabled: boolean): string {
  const [line, setLine] = useState("");
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    loadComputerStatus(controller.signal)
      .then((status) => { if (!controller.signal.aborted) setLine(cloudOrderLine(status)); })
      .catch(() => { if (!controller.signal.aborted) setLine(t("myDevices.cloud.offline")); });
    return () => controller.abort();
  }, [enabled]);
  return line || t("myDevices.cloud.asleep");
}

export function OrderGrip({ token, index, count, onMove }: OrderSlot & { onMove: (token: string, to: number) => void }) {
  const step = (to: number) => { if (to !== index) onMove(token, to); };
  return (
    // M-20261208-061: one small round badge carries the place; under the pointer or the keyboard it turns into
    // the grip, so a row no longer shows a number and a handle side by side. The « … » menu moves a row too.
    <button type="button" data-computer-order-handle="" draggable tabIndex={0}
      aria-label={t("myDevices.order.drag")} title={t("myDevices.order.drag")}
      className="group/grip relative flex size-[18px] shrink-0 cursor-grab items-center justify-center rounded-full after:absolute after:-inset-[3px] bg-ink/[0.08] text-[11px] leading-none tabular-nums text-ink-secondary transition-colors hover:bg-ink/[0.14] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 motion-reduce:transition-none"
      onDragStart={(event) => { event.dataTransfer.setData("text/plain", token); event.dataTransfer.effectAllowed = "move"; }}
      onKeyDown={(event) => {
        if (event.key === "ArrowUp" && index > 0) { event.preventDefault(); step(index - 1); }
        if (event.key === "ArrowDown" && index < count - 1) { event.preventDefault(); step(index + 1); }
      }}>
      <span data-computer-order-rank="" className="transition-opacity group-hover/grip:opacity-0 touch:opacity-0 group-focus-visible/grip:opacity-0 motion-reduce:transition-none">{index + 1}</span>
      <GripVertical size={12} aria-hidden="true" className="absolute opacity-0 transition-opacity group-hover/grip:opacity-100 touch:opacity-100 group-focus-visible/grip:opacity-100 motion-reduce:transition-none" />
    </button>
  );
}

export function orderMenuItems(slot: OrderSlot, onMove: (token: string, to: number) => void, close: () => void): ReactNode {
  const up = slot.index <= 0;
  const down = slot.index >= slot.count - 1;
  return (
    <>
      <PageMenuItem icon={ChevronUp} data-computer-order-up="" aria-disabled={up || undefined}
        onClick={() => { if (up) return; close(); onMove(slot.token, slot.index - 1); }}>{t("myDevices.order.up")}</PageMenuItem>
      <PageMenuItem icon={ChevronDown} data-computer-order-down="" aria-disabled={down || undefined}
        onClick={() => { if (down) return; close(); onMove(slot.token, slot.index + 1); }}>{t("myDevices.order.down")}</PageMenuItem>
    </>
  );
}

export function OrderDrop({ token, index, onMove, children }: { token: string; index: number; onMove: (token: string, to: number) => void; children: ReactNode }) {
  const over = (event: DragEvent) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    const dragged = event.dataTransfer.getData("text/plain");
    if (dragged && dragged !== token) onMove(dragged, index);
  };
  return <div onDragOver={over} onDrop={drop}>{children}</div>;
}

/** The Cloud place in the person's order. `line` comes from a peek. */
export function CloudOrderRow({ line, slot, onMove }: { line: string; slot: OrderSlot; onMove: (token: string, to: number) => void }) {
  const profile = useProfileLook();
  const name = t("myDevices.cloud");
  const title = (
    <div className="flex min-w-0 items-center gap-1.5">
      <OrderGrip {...slot} onMove={onMove} />
      <span className="truncate text-[13px] font-medium leading-[18px] text-ink" data-my-device-name="">{name}</span>
    </div>
  );
  const menu = { name, items: (close: () => void) => orderMenuItems(slot, onMove, close) };
  const rowData = { "data-my-device": "cloud", "data-computer-order": CLOUD_TOKEN };
  const row = profile
    ? <ComputerTableRow profile kind="my-device" icon={Cloud} title={title} type={name} presence={line} folded={line} online={false} rowData={rowData} menu={menu} />
    : <DeviceCardRow kind="my-device" icon={Cloud} title={title} line={line} online={false} rowData={rowData} menu={menu} />;
  return <OrderDrop token={slot.token} index={slot.index} onMove={onMove}>{row}</OrderDrop>;
}
