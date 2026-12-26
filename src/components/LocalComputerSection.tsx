// One-place setup for the isolated Local VM image and its shared/per-bot policy.
import { useCallback, useEffect, useRef, useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import { t } from "@/lib/i18n";
import { waitForLocalVmReady } from "@/lib/local-vm-readiness";
import { localVmViewerPath, openLocalVmViewer, withoutViewerUrl } from "@/lib/local-vm-workspace";
import type { LocaleKey } from "@/locales";
import {
  AlertTriangle,
  Check,
  Circle,
  Cloud,
  ExternalLink,
  Loader2,
  Moon,
  RefreshCw,
  RotateCcw,
  Server,
  Square,
  Trash2,
} from "lucide-react";
import { Card, CommandLine, DescribedRow, PillSelect, SettingsGroup, cardCount } from "./SettingsPrimitives";
import { SettingsText } from "./SettingsLink";
import { cn } from "@/lib/cn";
import type { AppState } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { boatComputerEnabled, vpsComputerEnabled } from "@/lib/feature-flags";
import { useDesktopBridgeStatus } from "@/lib/desktop-bridge";
import { canManageComputers } from "@/lib/viewer";
import { OrgComputerSettings } from "./settings/OrgComputerSettings";
import { ComputerCareSettings } from "./settings/ComputerCareSettings";
import { ComputerBrowserSettings } from "./settings/ComputerBrowserSettings";
import { SharedFolderControl, SharedFolderText } from "./LocalComputerSection.tsx-parts/SharedFolderControl";
import { LocalVmAutoStatus } from "./LocalComputerSection.tsx-parts/LocalVmAutoStatus";
import { SubPageEntry } from "./settings/sub-page-entry";
import { YourComputerCard } from "./settings/YourComputerCard";
// Messages lives in Connect apps > Mac > Messages (MessagesSetupView).
import { readableError } from "@/lib/plain-error";
import { reserveConnectionPage } from "./mcpServersModel";
import {
  vpsComputerShortId,
  computerInventoryRequest,
  confirmComputerAction,
  localVmEnsurePlan,
  localVmResetPlan,
  requestSharedFolder,
  sharedFolderPlan,
} from "./LocalComputerSection.tsx-parts/inventoryApi";
import type {
  Action,
  CloudComputerInventoryInstance,
  ComputerStateKind,
  LocalVmAutoState,
  LocalVmInventoryInstance,
  PendingCloudAction,
  Status,
  VpsComputerInventoryInstance,
} from "./LocalComputerSection.tsx-parts/types";
import { useComputerInventories } from "./LocalComputerSection.tsx-parts/useComputerInventories";

export type {
  CloudComputerInventoryInstance,
  CloudComputerInventoryPayload,
  CloudPostActionOverride,
  CloudPostActionOverrides,
  ComputerActionPlan,
  ComputerStateKind,
  LocalVmAutoState,
  LocalVmInventoryInstance,
  VpsComputerInventoryInstance,
} from "./LocalComputerSection.tsx-parts/types";

export {
  cloudComputerActionPlan,
  computerInventoryRequest,
  confirmComputerAction,
  localVmEnsurePlan,
  localVmResetPlan,
  perBotLocalVmDeletePlan,
  reconcileCloudInventoryPayload,
  reconcileCloudInventorySnapshot,
  vpsComputerRemovePlan,
} from "./LocalComputerSection.tsx-parts/inventoryApi";

const destinationLabelKeys: Record<LocalVmInventoryInstance["destination"], LocaleKey> = {
  auto: "vm.dest.auto",
  cloud: "place.cloud",
  vm: "vm.dest.vm",
  local: "vm.dest.local",
  browser: "vm.dest.browser",
  off: "vm.dest.off",
};

/** The badge's colour is decided by the kind, never by the label: a
 * translated label would silently stop matching `=== "Running"`. */
const stateLabelKeys: Record<ComputerStateKind, LocaleKey> = {
  unmanaged: "vm.state.notManaged",
  "in-use": "vm.state.inUse",
  stopped: "vm.state.stopped",
  running: "vm.state.running",
  attention: "vm.state.attention",
  sleeping: "vm.state.sleeping",
  "going-to-sleep": "vm.state.goingToSleep",
  starting: "vm.state.starting",
  restarting: "vm.state.restarting",
  removing: "vm.state.removing",
  paused: "vm.state.paused",
};

export function computerStateLabel(kind: ComputerStateKind): string {
  return t(stateLabelKeys[kind]);
}

export function localVmInventoryStateKind(instance: LocalVmInventoryInstance): ComputerStateKind {
  if (!instance.managed) return "unmanaged";
  if (instance.inUse) return "in-use";
  if (instance.container === "stopped") return "stopped";
  if (instance.ready) return "running";
  return "attention";
}

export function localVmInventoryState(instance: LocalVmInventoryInstance): string {
  return computerStateLabel(localVmInventoryStateKind(instance));
}

export function cloudComputerInventoryStateKind(
  instance: CloudComputerInventoryInstance,
): ComputerStateKind {
  if (instance.inUse) return "in-use";
  if (instance.state === "removing") return "removing";
  if (["archived", "stopped"].includes(instance.state)) return "sleeping";
  if (["archiving", "stopping"].includes(instance.state)) return "going-to-sleep";
  if (["idle", "ready", "running"].includes(instance.state)) return "running";
  if (["init", "provisioning", "provisioned", "cloning", "starting"].includes(instance.state)) return "starting";
  return "attention";
}

export function cloudComputerInventoryState(instance: CloudComputerInventoryInstance): string {
  return computerStateLabel(cloudComputerInventoryStateKind(instance));
}

function cloudComputerCanSleep(instance: CloudComputerInventoryInstance): boolean {
  return ["idle", "ready", "running"].includes(instance.state);
}

export function vpsComputerInventoryStateKind(
  instance: VpsComputerInventoryInstance,
): ComputerStateKind {
  if (instance.inUse) return "in-use";
  if (instance.state === "running") return "running";
  if (instance.state === "restarting") return "restarting";
  if (instance.state === "removing") return "removing";
  if (["created", "exited"].includes(instance.state)) return "stopped";
  if (instance.state === "paused") return "paused";
  return "attention";
}

export function vpsComputerInventoryState(instance: VpsComputerInventoryInstance): string {
  return computerStateLabel(vpsComputerInventoryStateKind(instance));
}

export { vpsComputerShortId };

export function VpsComputersCard({
  instances,
  configured,
  sshAlias,
  loading,
  removingName,
  error,
  unavailableReason,
  onRefresh,
  onRemove,
}: {
  instances: VpsComputerInventoryInstance[];
  configured: boolean | null;
  sshAlias: string | null;
  loading: boolean;
  removingName: string | null;
  error: string | null;
  unavailableReason: string | null;
  onRefresh: () => void;
  onRemove: (instance: VpsComputerInventoryInstance) => void;
}) {
  return (
    <Card
      collapsible
      cardId="computer.vps"
      defaultOpen={false}
      title={t("vm.vps.title")}
      subtitle={t("vm.vps.subtitle")}
      summary={configured === false || !sshAlias
        ? t("settings.card.notSet")
        : `${sshAlias} · ${cardCount("computers", instances.length)}`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="text-[12px] text-ink-secondary">
          {configured === true
            ? t("vm.vps.sshHost", { alias: sshAlias ?? t("vm.vps.configuredFallback") })
            : configured === false
              ? <SettingsText text={t("vm.vps.needsAlias")} links={{ settings: { section: "connections", cardId: "connections.integrations" } }} />
              : t("vm.vps.refreshHint")}
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading || removingName !== null}
          aria-label={t("vm.vps.refreshAria")}
          className="flex shrink-0 items-center gap-1.5 rounded-lg border border-hairline/40 px-2.5 py-1.5 text-[12px] text-ink-secondary hover:bg-control hover:text-ink disabled:opacity-40"
        >
          <RefreshCw size={12} className={cn(loading && "animate-spin")} /> {t("vm.refresh")}
        </button>
      </div>

      {error && <p role="alert" className="mt-2 text-[12px] leading-4 text-danger">{error}</p>}

      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {loading
          ? t("vm.vps.checking")
          : unavailableReason
            ? t("vm.vps.unavailable", { reason: unavailableReason })
            : configured === false
              ? t("vm.vps.notConfigured")
              : instances.length === 1
                ? t("vm.vps.foundOne")
                : t("vm.vps.foundMany", { count: instances.length })}
      </p>

      <div
        aria-busy={loading || removingName !== null}
        className="mt-3 overflow-hidden rounded-xl border border-hairline/40"
      >
        {loading && instances.length === 0 ? (
          <div className="flex items-center gap-2 px-3 py-4 text-[13px] text-ink-secondary">
            <Loader2 size={13} className="animate-spin" /> {t("vm.vps.checkingList")}
          </div>
        ) : unavailableReason ? (
          <div className="flex items-center gap-2 px-3 py-4 text-[13px] text-ink-secondary">
            <AlertTriangle size={14} className="shrink-0 text-warning" /> {unavailableReason}
          </div>
        ) : configured === false ? (
          <div className="flex items-center gap-2 px-3 py-4 text-[13px] text-ink-secondary">
            <Server size={14} className="shrink-0" /> {t("vm.vps.notConfigured")}
          </div>
        ) : instances.length === 0 ? (
          <div className="px-3 py-4 text-[13px] text-ink-secondary">{t("vm.vps.noneFound")}</div>
        ) : instances.map((instance, index) => {
          const kind = vpsComputerInventoryStateKind(instance);
          const state = computerStateLabel(kind);
          const removing = removingName === instance.name;
          const shortId = vpsComputerShortId(instance.name);
          return (
            <div
              key={instance.name}
              className={cn(
                "flex items-start justify-between gap-3 px-3 py-3",
                index > 0 && "border-t border-hairline/35",
              )}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-[13.5px] font-medium text-ink" title={instance.orphaned ? shortId : undefined}>
                    {instance.orphaned ? t("vm.vps.orphanUnnamed") : instance.ownerName}
                  </span>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[11px]",
                      instance.inUse || kind === "running"
                        ? "bg-accent/15 text-accent-text"
                        : kind === "stopped" || kind === "paused"
                          ? "bg-control text-ink-secondary"
                          : "bg-warning/15 text-warning",
                    )}
                  >
                    {state}
                  </span>
                </div>
                <div className="mt-1 text-[11.5px] text-ink-secondary">
                  {instance.orphaned ? t("vm.owner.gone") : t("vm.owner.owned")}
                </div>
                {instance.inUse && (
                  <div className="mt-1 text-[11.5px] text-ink-secondary">{t("vm.vps.stopFirst")}</div>
                )}
              </div>
              <button
                type="button"
                onClick={() => onRemove(instance)}
                disabled={loading || instance.inUse || removingName !== null}
                aria-busy={removing || undefined}
                title={t("vm.vps.removeTitle")}
                className="flex shrink-0 items-center gap-1.5 rounded-lg bg-danger/10 px-2.5 py-1.5 text-[12px] font-medium text-danger hover:bg-danger/15 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {removing ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                {t("vm.vps.remove")}
              </button>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

export function CloudComputersCard({
  instances,
  configured,
  loading,
  pending,
  error,
  unavailableReason,
  onRefresh,
  onSleep,
  onDelete,
}: {
  instances: CloudComputerInventoryInstance[];
  configured: boolean | null;
  loading: boolean;
  pending: PendingCloudAction;
  error: string | null;
  unavailableReason: string | null;
  onRefresh: () => void;
  onSleep: (instance: CloudComputerInventoryInstance) => void;
  onDelete: (instance: CloudComputerInventoryInstance) => void;
}) {
  return (
    <Card
      collapsible
      cardId="computer.cloud"
      defaultOpen={false}
      title={t("vm.cloud.title")}
      subtitle={t("vm.cloud.subtitle")}
      summary={configured === false
        ? t("settings.card.notConnected")
        : cardCount("computers", instances.length)}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="text-[12px] text-ink-secondary">
          {configured === true
            ? t("vm.cloud.includesOrphans")
            : configured === false
              ? <SettingsText text={t("vm.cloud.needsKey")} links={{ settings: { section: "connections", cardId: "connections.integrations" } }} />
              : t("vm.cloud.refreshHint")}
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading || pending !== null}
          aria-label={t("vm.cloud.refreshAria")}
          className="flex shrink-0 items-center gap-1.5 rounded-lg border border-hairline/40 px-2.5 py-1.5 text-[12px] text-ink-secondary hover:bg-control hover:text-ink disabled:opacity-40"
        >
          <RefreshCw size={12} className={cn(loading && "animate-spin")} /> {t("vm.refresh")}
        </button>
      </div>

      {error && <p role="alert" className="mt-2 text-[12px] leading-4 text-danger">{error}</p>}

      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {loading
          ? t("vm.cloud.checking")
          : unavailableReason
            ? t("vm.cloud.unavailable", { reason: unavailableReason })
            : configured === false
              ? t("vm.cloud.notConnected")
              : instances.length === 1
                ? t("vm.cloud.foundOne")
                : t("vm.cloud.foundMany", { count: instances.length })}
      </p>

      <div
        aria-busy={loading || pending !== null}
        className="mt-3 overflow-hidden rounded-xl border border-hairline/40"
      >
        {loading && instances.length === 0 ? (
          <div className="flex items-center gap-2 px-3 py-4 text-[13px] text-ink-secondary">
            <Loader2 size={13} className="animate-spin" /> {t("vm.cloud.checkingList")}
          </div>
        ) : unavailableReason ? (
          <div className="flex items-center gap-2 px-3 py-4 text-[13px] text-ink-secondary">
            <AlertTriangle size={14} className="shrink-0 text-warning" /> {unavailableReason}
          </div>
        ) : configured === false ? (
          <div className="flex items-center gap-2 px-3 py-4 text-[13px] text-ink-secondary">
            <Cloud size={14} className="shrink-0" /> {t("vm.cloud.notConnected")}
          </div>
        ) : instances.length === 0 ? (
          <div className="px-3 py-4 text-[13px] text-ink-secondary">{t("vm.cloud.noneFound")}</div>
        ) : instances.map((instance, index) => {
          const kind = cloudComputerInventoryStateKind(instance);
          const state = computerStateLabel(kind);
          const isPending = pending?.boxId === instance.boxId;
          const canSleep = cloudComputerCanSleep(instance);
          const isRemoving = kind === "removing";
          return (
            <div
              key={instance.boxId}
              className={cn(
                "flex items-start justify-between gap-3 px-3 py-3",
                index > 0 && "border-t border-hairline/35",
              )}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-[13.5px] font-medium text-ink">
                    {instance.orphaned ? t("vm.cloud.orphan") : instance.ownerName}
                  </span>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[11px]",
                      instance.inUse || kind === "running"
                        ? "bg-accent/15 text-accent-text"
                        : kind === "sleeping" || kind === "going-to-sleep"
                          ? "bg-control text-ink-secondary"
                          : "bg-warning/15 text-warning",
                    )}
                  >
                    {state}
                  </span>
                </div>
                <div className="mt-1 break-all text-[11.5px] text-ink-secondary" title={instance.name}>
                  {instance.orphaned ? t("vm.owner.gone") : t("vm.owner.owned")}
                </div>
                {instance.inUse && (
                  <div className="mt-1 text-[11.5px] text-ink-secondary">{t("vm.cloud.stopFirst")}</div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onSleep(instance)}
                  disabled={loading || instance.inUse || pending !== null || !canSleep}
                  aria-busy={isPending && pending?.action === "sleep" ? true : undefined}
                  title={canSleep ? t("vm.cloud.sleepTitle") : t("vm.cloud.sleepBlocked", { state: state.toLowerCase() })}
                  className="flex items-center gap-1.5 rounded-lg border border-hairline/40 px-2.5 py-1.5 text-[12px] text-ink-secondary hover:bg-control hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {isPending && pending?.action === "sleep" ? <Loader2 size={12} className="animate-spin" /> : <Moon size={12} />}
                  {t("vm.cloud.sleep")}
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(instance)}
                  disabled={loading || instance.inUse || pending !== null || isRemoving}
                  aria-busy={isPending && pending?.action === "delete" ? true : undefined}
                  title={t("vm.cloud.deleteTitle")}
                  className="flex items-center gap-1.5 rounded-lg bg-danger/10 px-2.5 py-1.5 text-[12px] font-medium text-danger hover:bg-danger/15 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {isPending && pending?.action === "delete" ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                  {t("common.delete")}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

export function LocalVmInventoryCard({
  instances,
  maxInstances,
  loading,
  deletingBotId,
  sharingBotId = null,
  sharedFolderPath = "",
  error,
  unavailableReason,
  onRefresh,
  onDelete,
  onShareFolder,
}: {
  instances: LocalVmInventoryInstance[];
  maxInstances: number;
  loading: boolean;
  deletingBotId: string | null;
  /** The bot whose desktop is being created again with its shared folder. */
  sharingBotId?: string | null;
  /** Where a shared folder is in each desktop. */
  sharedFolderPath?: string;
  error: string | null;
  unavailableReason: string | null;
  onRefresh: () => void;
  onDelete: (instance: LocalVmInventoryInstance) => void;
  onShareFolder?: (instance: LocalVmInventoryInstance, folder: string | null) => void;
}) {
  return (
    <Card
      collapsible
      cardId="computer.perBotInventory"
      title={t("vm.perBot.title")}
      summary={unavailableReason
        ? t("vm.perBot.inventoryUnavailable")
        : t("vm.perBot.created", { count: instances.length, max: maxInstances })}
      subtitle={t("vm.perBot.subtitle", {
        count: unavailableReason
          ? t("vm.perBot.inventoryUnavailable")
          : t("vm.perBot.created", { count: instances.length, max: maxInstances }),
      })}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="text-[12px] text-ink-secondary">
          {t("vm.perBot.deleteHint")}
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading || deletingBotId !== null}
          aria-label={t("vm.perBot.refreshAria")}
          className="flex shrink-0 items-center gap-1.5 rounded-lg border border-hairline/40 px-2.5 py-1.5 text-[12px] text-ink-secondary hover:bg-control hover:text-ink disabled:opacity-40"
        >
          <RefreshCw size={12} className={cn(loading && "animate-spin")} /> {t("vm.refresh")}
        </button>
      </div>

      {error && <p role="alert" className="mt-2 text-[12px] leading-4 text-danger">{error}</p>}

      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {loading
          ? t("vm.perBot.checking")
          : unavailableReason
            ? t("vm.perBot.unavailable", { reason: unavailableReason })
            : instances.length === 1
              ? t("vm.perBot.foundOne")
              : t("vm.perBot.foundMany", { count: instances.length })}
      </p>

      <div
        aria-busy={loading || deletingBotId !== null}
        className="mt-3 overflow-hidden rounded-xl border border-hairline/40"
      >
        {loading && instances.length === 0 ? (
          <div className="flex items-center gap-2 px-3 py-4 text-[13px] text-ink-secondary">
            <Loader2 size={13} className="animate-spin" /> {t("vm.perBot.checkingList")}
          </div>
        ) : unavailableReason ? (
          <div className="flex items-center gap-2 px-3 py-4 text-[13px] text-ink-secondary">
            <AlertTriangle size={14} className="shrink-0 text-warning" /> {unavailableReason}
          </div>
        ) : instances.length === 0 ? (
          <div className="px-3 py-4 text-[13px] text-ink-secondary">{t("vm.perBot.none")}</div>
        ) : instances.map((instance, index) => {
          const state = localVmInventoryState(instance);
          const deleting = deletingBotId === instance.botId;
          const managed = instance.managed === true;
          return (
            <div
              key={instance.botId}
              className={cn(
                "flex items-start justify-between gap-3 px-3 py-3",
                index > 0 && "border-t border-hairline/35",
              )}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-[13.5px] font-medium text-ink">{instance.name}</span>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[11px]",
                      !managed
                        ? "bg-warning/15 text-warning"
                        : instance.inUse || instance.ready
                          ? "bg-success/15 text-success"
                          : instance.container === "stopped"
                            ? "bg-control text-ink-secondary"
                            : "bg-warning/15 text-warning",
                    )}
                  >
                    {state}
                  </span>
                </div>
                <div className="mt-1 text-[11.5px] text-ink-secondary">
                  {t("vm.perBot.destination", { destination: t(destinationLabelKeys[instance.destination]) })}
                </div>
                {!managed && (
                  <div className="mt-1 text-[11.5px] text-warning">
                    {t("vm.perBot.unmanaged")}
                  </div>
                )}
                {managed && instance.problem && !instance.inUse && (
                  <div className="mt-1 text-[11.5px] text-warning">{instance.problem}</div>
                )}
                {managed && instance.inUse && (
                  <div className="mt-1 text-[11.5px] text-ink-secondary">{t("vm.perBot.stopFirst")}</div>
                )}
                {managed && onShareFolder && (
                  <div className="mt-2 flex flex-col gap-1.5 text-[11.5px] text-ink-secondary">
                    <div><SharedFolderText folder={instance.sharedFolder ?? null} guestPath={sharedFolderPath} /></div>
                    <SharedFolderControl
                      folder={instance.sharedFolder ?? null}
                      busy={sharingBotId === instance.botId}
                      disabled={loading || instance.inUse || deletingBotId !== null || sharingBotId !== null}
                      desktop={instance.name}
                      onSave={(folder) => onShareFolder(instance, folder)}
                    />
                  </div>
                )}
              </div>
              {managed && <button
                type="button"
                onClick={() => onDelete(instance)}
                disabled={loading || instance.inUse || deletingBotId !== null || sharingBotId !== null}
                aria-busy={deleting || undefined}
                title={
                  instance.inUse
                    ? t("vm.perBot.deleteBlocked")
                    : t("vm.perBot.deleteTitle", { name: instance.name })
                }
                className="flex shrink-0 items-center gap-1.5 rounded-lg bg-danger/10 px-2.5 py-1.5 text-[12px] font-medium text-danger hover:bg-danger/15 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {deleting ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                {t("common.delete")}
              </button>}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/** The first setup step still to do, for the collapsed Setup card. */
export function setupStep(status: Pick<Status, "runtime" | "daemonUp" | "image">): number {
  if (!status.runtime) return 1;
  if (!status.daemonUp) return 2;
  if (!status.image) return 3;
  return 4;
}

function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children?: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <div
        className={cn(
          "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-[11px]",
          done ? "bg-success/20 text-success" : "border border-hairline/50 text-ink-secondary",
        )}
      >
        {done ? <Check size={12} /> : n}
      </div>
      <div className="min-w-0 flex-1">
        <div className={cn("text-[14px]", done ? "text-ink-secondary line-through" : "text-ink")}>{title}</div>
        {!done && children && <div className="mt-2 flex flex-col items-start gap-2 [&>*]:max-w-full">{children}</div>}
      </div>
    </div>
  );
}

function ActionButton({
  action,
  pending,
  children,
  onClick,
  danger = false,
}: {
  action: Action;
  pending: Action | null;
  children: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      aria-busy={pending === action}
      disabled={pending !== null}
      className={cn(
        "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-medium disabled:opacity-50",
        danger ? "bg-danger/15 text-danger hover:bg-danger/20" : "bg-accent text-accent-ink hover:brightness-110",
      )}
    >
      {pending === action && <Loader2 size={13} className="animate-spin" />}
      {children}
    </button>
  );
}

// Mirrors localVm.idleTimeoutMinutes in server/config.ts; the server is the
// authority and rejects anything outside these bounds.
const MIN_LOCAL_VM_IDLE_TIMEOUT_MINUTES = 5;
const MAX_LOCAL_VM_IDLE_TIMEOUT_MINUTES = 1_440;
const DEFAULT_LOCAL_VM_IDLE_TIMEOUT_MINUTES = 10;
const MIN_LOCAL_VM_MEMORY_GB = 2;
const MAX_LOCAL_VM_MEMORY_GB = 128;
const DEFAULT_LOCAL_VM_MEMORY_GB = 4;
const MIN_LOCAL_VM_CPUS = 1;
const MAX_LOCAL_VM_CPUS = 64;
const DEFAULT_LOCAL_VM_CPUS = 2;

/** A whole number of minutes within the server's bounds, or null. */
export function parseLocalVmIdleTimeoutMinutes(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const minutes = Number(trimmed);
  return minutes >= MIN_LOCAL_VM_IDLE_TIMEOUT_MINUTES && minutes <= MAX_LOCAL_VM_IDLE_TIMEOUT_MINUTES ? minutes : null;
}

export function LocalVmIdleTimeoutSetting({
  minutes,
  disabled,
  onSave,
}: {
  minutes: number;
  disabled: boolean;
  onSave: (minutes: number) => Promise<void>;
}) {
  const [value, setValue] = useState(String(minutes));
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  // The status poll keeps refreshing the confirmed value; never overwrite
  // what the person is typing.
  useEffect(() => {
    if (!dirty) setValue(String(minutes));
  }, [minutes, dirty]);

  const save = async () => {
    if (!dirty || saving) return;
    const parsed = parseLocalVmIdleTimeoutMinutes(value);
    if (parsed === null) {
      setError(t("vm.idle.range"));
      return;
    }
    setSaving(true);
    try {
      await onSave(parsed);
      setValue(String(parsed));
      setDirty(false);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("vm.idle.error"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <label htmlFor="local-vm-idle-timeout" className="text-[13px] text-ink">{t("vm.idle.label")}</label>
          <div id="local-vm-idle-timeout-help" className="text-[11.5px] text-ink-secondary">{t("vm.idle.detail")}</div>
        </div>
        <div
          className={cn(
            "flex w-[150px] shrink-0 items-center rounded-lg border bg-control",
            error ? "border-danger/60" : "border-hairline/40 focus-within:border-focus",
          )}
        >
          <input
            id="local-vm-idle-timeout"
            type="number"
            min={MIN_LOCAL_VM_IDLE_TIMEOUT_MINUTES}
            max={MAX_LOCAL_VM_IDLE_TIMEOUT_MINUTES}
            step={1}
            inputMode="numeric"
            value={value}
            disabled={disabled || saving}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "local-vm-idle-timeout-error local-vm-idle-timeout-help" : "local-vm-idle-timeout-help"}
            onChange={(event) => {
              setValue(event.target.value);
              setDirty(true);
              setError("");
            }}
            onBlur={() => void save()}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
            className="min-w-0 flex-1 bg-transparent px-2.5 py-1.5 text-[13px] tabular-nums text-ink focus:outline-none disabled:opacity-50"
          />
          <span className="pr-2.5 text-[12.5px] text-ink-secondary">{t("vm.idle.minutes")}</span>
        </div>
      </div>
      {error ? (
        <p id="local-vm-idle-timeout-error" role="alert" className="mt-1.5 text-[12px] text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function parseWholeInRange(value: string, min: number, max: number): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return n >= min && n <= max ? n : null;
}

/** Memory and CPU for each Local VM desktop (localVm.memoryGb / localVm.cpus). */
export function LocalVmResourcesSetting({
  memoryGb,
  cpus,
  disabled,
  onSave,
}: {
  memoryGb: number;
  cpus: number;
  disabled: boolean;
  onSave: (next: { memoryGb: number; cpus: number }) => Promise<void>;
}) {
  const [memory, setMemory] = useState(String(memoryGb));
  const [cpu, setCpu] = useState(String(cpus));
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!dirty) {
      setMemory(String(memoryGb));
      setCpu(String(cpus));
    }
  }, [memoryGb, cpus, dirty]);

  const save = async () => {
    if (!dirty || saving) return;
    const nextMemory = parseWholeInRange(memory, MIN_LOCAL_VM_MEMORY_GB, MAX_LOCAL_VM_MEMORY_GB);
    const nextCpus = parseWholeInRange(cpu, MIN_LOCAL_VM_CPUS, MAX_LOCAL_VM_CPUS);
    if (nextMemory === null || nextCpus === null) {
      setError(t("vm.resources.range"));
      return;
    }
    setSaving(true);
    try {
      await onSave({ memoryGb: nextMemory, cpus: nextCpus });
      setMemory(String(nextMemory));
      setCpu(String(nextCpus));
      setDirty(false);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("vm.resources.error"));
    } finally {
      setSaving(false);
    }
  };

  const field = (
    id: string,
    label: string,
    value: string,
    setValue: (next: string) => void,
    min: number,
    max: number,
    unit: string,
  ) => (
    <div className="flex items-center justify-between gap-3">
      <label htmlFor={id} className="text-[13px] text-ink">{label}</label>
      <div
        className={cn(
          "flex w-[120px] shrink-0 items-center rounded-lg border bg-control",
          error ? "border-danger/60" : "border-hairline/40 focus-within:border-focus",
        )}
      >
        <input
          id={id}
          type="number"
          min={min}
          max={max}
          step={1}
          inputMode="numeric"
          value={value}
          disabled={disabled || saving}
          aria-invalid={Boolean(error)}
          onChange={(event) => {
            setValue(event.target.value);
            setDirty(true);
            setError("");
          }}
          onBlur={() => void save()}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
          className="min-w-0 flex-1 bg-transparent px-2.5 py-1.5 text-[13px] tabular-nums text-ink focus:outline-none disabled:opacity-50"
        />
        <span className="pr-2.5 text-[12.5px] text-ink-secondary">{unit}</span>
      </div>
    </div>
  );

  return (
    <div className="mt-3 flex flex-col gap-2" data-local-vm-resources="">
      <div className="text-[11.5px] text-ink-secondary">{t("vm.resources.detail")}</div>
      {field("local-vm-memory", t("vm.resources.memory"), memory, setMemory, MIN_LOCAL_VM_MEMORY_GB, MAX_LOCAL_VM_MEMORY_GB, t("vm.resources.gb"))}
      {field("local-vm-cpus", t("vm.resources.cpus"), cpu, setCpu, MIN_LOCAL_VM_CPUS, MAX_LOCAL_VM_CPUS, t("vm.resources.cores"))}
      {error ? (
        <p role="alert" className="text-[12px] text-danger">{error}</p>
      ) : null}
    </div>
  );
}

export { LocalVmAutoStatus, localVmAutoAction, localVmAutoLabel } from "./LocalComputerSection.tsx-parts/LocalVmAutoStatus";

export function LocalComputerSection({ part = "main" }: {
  /** `advanced`: the page one step further (where the bots work, the disk saver, the browser), M-20261208-057. */
  part?: "main" | "advanced";
} = {}) {
  const confirm = useConfirm();
  const confirmDanger = (message: string) => confirm({
    title: message,
    confirmLabel: t("common.confirm"),
    tone: "danger",
  });
  const storeState = useStoreFields("config");
  const dispatch = useStoreDispatch();
  // Installation inventories are admin routes. A member's own computer is
  // OrgComputerSettings; probing these every 5s only produces 403s.
  const manageComputers = canManageComputers(storeState.config);
  // Experimental (Settings > Developer > Experimental features): off hides the cards.
  const boatOn = manageComputers && boatComputerEnabled(storeState.config);
  const vpsOn = manageComputers && vpsComputerEnabled(storeState.config);
  // An organization server (a desktop bridge status exists): the Local VM is
  // the one on the person's own computer, set up through their desktop app,
  // and their server environment sits beside it (OrgComputerSettings).
  const orgBridge = useDesktopBridgeStatus();
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<Action | null>(null);
  const actionController = useRef<AbortController | null>(null);
  useEffect(() => () => actionController.current?.abort(), []);
  const [error, setError] = useState<string | null>(null);
  const [policyPending, setPolicyPending] = useState(false);
  const [sharingFolder, setSharingFolder] = useState(false);
  const [autoPending, setAutoPending] = useState<"ensure" | "reset" | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [announcement, setAnnouncement] = useState("");

  const inventories = useComputerInventories({
    manageComputers: manageComputers && part === "advanced",
    statusMode: status?.mode,
    confirmDanger,
    setAnnouncement,
  });

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch(...computerInventoryRequest("status", signal));
    const body = withoutViewerUrl<Status & { error?: string }>(await response.json().catch(() => ({})));
    // The poll loop can be cleaned up mid-flight; a resolved-but-stale read
    // must never overwrite the state of whoever unmounted us.
    if (signal?.aborted) return;
    if (!response.ok) throw new Error(body.error ?? t("vm.err.status", { code: response.status }));
    setStatus(body);
    setError(null);
    return body;
  }, []);

  useEffect(() => {
    if (!manageComputers || part !== "advanced") return;
    let active = true;
    let timer: number | undefined;
    let controller: AbortController | undefined;
    const poll = async () => {
      controller = new AbortController();
      try {
        await refresh(controller.signal);
      } catch (e) {
        if (active && !(e instanceof DOMException && e.name === "AbortError")) {
          setStatus(null);
          setError(readableError(e));
        }
      } finally {
        if (active) {
          setLoading(false);
          timer = window.setTimeout(() => void poll(), 5000);
        }
      }
    };
    void poll();
    return () => {
      active = false;
      controller?.abort();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [manageComputers, part, refresh, refreshKey]);

  const post = async (action: Exclude<Action, "recreate">, signal: AbortSignal) => {
    const response = await fetch(`/api/local-computer/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
      signal,
    });
    const body = withoutViewerUrl<Status & { error?: string }>(await response.json().catch(() => ({})));
    const errorKeys: Record<Exclude<Action, "recreate">, LocaleKey> = {
      pull: "vm.err.prepare",
      run: "vm.err.create",
      start: "vm.err.start",
      stop: "vm.err.stop",
      remove: "vm.deleteError",
    };
    if (!response.ok) throw new Error(body.error ?? t(errorKeys[action]));
    signal.throwIfAborted();
    setStatus(body);
    return body;
  };

  const act = async (action: Action) => {
    if (pending !== null || actionController.current) return;
    const controller = new AbortController();
    actionController.current = controller;
    setPending(action);
    setError(null);
    try {
      if (action === "remove" && !(await confirmDanger(t("vm.confirm.deleteShared")))) return;
      if (action === "recreate" && !(await confirmDanger(t("vm.confirm.recreate")))) return;
      let result: Status;
      if (action === "recreate") {
        await post("remove", controller.signal);
        result = await post("run", controller.signal);
      } else {
        result = await post(action, controller.signal);
      }
      if (action === "run" || action === "start" || action === "recreate") {
        result = await waitForLocalVmReady(
          result,
          async () => (await refresh(controller.signal)) ?? result,
          controller.signal,
        );
        if (!result.ready) throw new Error(result.problem ?? t("vm.err.start"));
      }
      await refresh();
      setAnnouncement(
        action === "remove"
          ? t("vm.announce.deleted")
          : action === "stop"
            ? t("vm.announce.stopped")
            : t("vm.announce.updated"),
      );
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(readableError(e));
    } finally {
      actionController.current = null;
      if (!controller.signal.aborted) setPending(null);
    }
  };

  const savePolicy = async (mode: Status["mode"], maxInstances: number) => {
    setPolicyPending(true);
    setError(null);
    try {
      const response = await fetch("/api/config", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ localVm: { mode, maxInstances } }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? t("vm.policyError"));
      setStatus((current) => current ? { ...current, mode, max_instances: maxInstances } : current);
      await refresh();
    } catch (e) {
      setError(readableError(e));
    } finally {
      setPolicyPending(false);
    }
  };

  const saveIdleTimeout = async (idleTimeoutMinutes: number) => {
    const response = await fetch("/api/config", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ localVm: { idleTimeoutMinutes } }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? t("vm.idle.error"));
    setStatus((current) => current ? { ...current, idle_timeout_ms: idleTimeoutMinutes * 60_000 } : current);
  };

  const saveResources = async (next: { memoryGb: number; cpus: number }) => {
    const response = await fetch("/api/config", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ localVm: next }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? t("vm.resources.error"));
    if (body.localVm && storeState.config) {
      dispatch({ type: "configStatus", config: { ...storeState.config, localVm: body.localVm } });
    }
  };

  const autoBusy = pending !== null || autoPending !== null || policyPending || sharingFolder;

  const shareFolder = async (folder: string | null) => {
    if (autoBusy) return;
    const request = await confirmComputerAction(
      sharedFolderPlan(null, folder, { exists: status?.container !== "missing", folder: status?.shared_folder ?? null }),
      confirmDanger,
    );
    if (!request) return;
    setSharingFolder(true);
    setError(null);
    try {
      await requestSharedFolder(request);
      setAnnouncement(t("vm.sharedFolder.announce"));
      await refresh();
    } catch (e) {
      setError(readableError(e));
    } finally {
      setSharingFolder(false);
    }
  };

  // The person's own Start or Retry: a fresh budget for the automatic care.
  // The answer says where the care is right now; the poll brings the rest.
  const ensureVm = async () => {
    if (autoBusy) return;
    setAutoPending("ensure");
    setError(null);
    try {
      const [url, init] = localVmEnsurePlan().request;
      const response = await fetch(url, init);
      const body = await response.json().catch(() => ({})) as { auto?: LocalVmAutoState | null; error?: string };
      if (!response.ok) throw new Error(body.error ?? t("vm.auto.ensureError"));
      setStatus((current) => current ? { ...current, auto: body.auto ?? current.auto } : current);
      setAnnouncement(t("vm.auto.announce"));
    } catch (e) {
      setError(readableError(e));
    } finally {
      setAutoPending(null);
    }
  };

  // Reset: delete this computer's Local VMs and let the automatic care
  // create the shared one again. A bot using one, or a setup action still
  // running, answers 409 and is said in the person's language.
  const resetVm = async () => {
    if (autoBusy) return;
    const perBotNow = status?.mode === "per-bot";
    const request = await confirmComputerAction(localVmResetPlan(perBotNow), confirmDanger);
    if (!request) return;
    setAutoPending("reset");
    setError(null);
    try {
      const response = await fetch(...request);
      const body = await response.json().catch(() => ({})) as { error?: string; code?: string };
      if (!response.ok) throw new Error(body.code === "in_use" ? t("vm.reset.inUse") : (body.error ?? t("vm.reset.error")));
      setStatus(withoutViewerUrl<Status>(body));
      if (perBotNow) inventories.bumpInventoryRefresh();
      setAnnouncement(t("vm.reset.announce"));
    } catch (e) {
      setError(readableError(e));
    } finally {
      setAutoPending(null);
    }
  };

  const c = status?.commands;
  const ready = status?.ready === true;
  const existing = status?.container !== "missing";
  const needsRecreate = Boolean(
    existing &&
      (!status?.imageMatches ||
        !status?.managed ||
        status?.network === "unsafe" ||
        status?.security === "unsafe" ||
        status?.persistence === "unsafe"),
  );
  const unavailable = !loading && !status;
  const perBot = status?.mode === "per-bot";
  const perBotRuntimeUnsupported = perBot && status?.runtime === "container";
  const headerReady = perBot ? Boolean(status?.daemonUp && status?.image && !perBotRuntimeUnsupported) : ready;

  const statusText = loading
    ? t("common.checking")
    : unavailable
      ? t("vm.main.statusUnavailable")
      : perBot && headerReady
        ? t("vm.main.readyPerBot")
        : perBotRuntimeUnsupported
          ? t("vm.main.perBotUnsupported")
          : ready
            ? t("vm.main.ready")
            : (status?.problem ?? t("vm.main.notReady"));

  return (
    <LocalComputerSectionView
      part={part}
      announcement={announcement}
      orgBridge={orgBridge}
      storeState={storeState}
      boatOn={boatOn}
      vpsOn={vpsOn}
      manageComputers={manageComputers}
      status={status}
      loading={loading}
      pending={pending}
      error={error}
      policyPending={policyPending}
      autoBusy={autoBusy}
      c={c}
      ready={ready}
      existing={existing}
      needsRecreate={needsRecreate}
      unavailable={unavailable}
      perBot={perBot}
      perBotRuntimeUnsupported={perBotRuntimeUnsupported}
      headerReady={headerReady}
      statusText={statusText}
      inventories={inventories}
      onRecheck={() => {
        setLoading(true);
        setRefreshKey((key) => key + 1);
        inventories.bumpInventoryRefresh();
      }}
      onAct={(action) => void act(action)}
      onWatch={() => void openLocalVmViewer(() => fetch(localVmViewerPath()), reserveConnectionPage()).then((opened) => { if (!opened) setError(t("notice.openFailed")); })}
      onEnsure={() => void ensureVm()}
      onReset={() => void resetVm()}
      sharingFolder={sharingFolder}
      onShareFolder={(folder) => void shareFolder(folder)}
      onSavePolicy={(mode, max) => void savePolicy(mode, max)}
      onSaveIdleTimeout={saveIdleTimeout}
      resources={{
        memoryGb: storeState.config?.localVm?.memoryGb ?? DEFAULT_LOCAL_VM_MEMORY_GB,
        cpus: storeState.config?.localVm?.cpus ?? DEFAULT_LOCAL_VM_CPUS,
      }}
      onSaveResources={saveResources}
    />
  );
}


function LocalComputerSectionView({
  part,
  announcement,
  orgBridge,
  storeState,
  boatOn,
  vpsOn,
  manageComputers,
  status,
  loading,
  pending,
  error,
  policyPending,
  autoBusy,
  c,
  ready,
  existing,
  needsRecreate,
  unavailable,
  perBot,
  perBotRuntimeUnsupported,
  headerReady,
  statusText,
  inventories,
  onRecheck,
  onWatch,
  onAct,
  onEnsure,
  onReset,
  sharingFolder,
  onShareFolder,
  onSavePolicy,
  onSaveIdleTimeout,
  resources,
  onSaveResources,
}: {
  part: "main" | "advanced";
  announcement: string;
  orgBridge: ReturnType<typeof useDesktopBridgeStatus>;
  storeState: Pick<AppState, "config">;
  boatOn: boolean;
  vpsOn: boolean;
  manageComputers: boolean;
  status: Status | null;
  loading: boolean;
  pending: Action | null;
  error: string | null;
  policyPending: boolean;
  autoBusy: boolean;
  c: Status["commands"] | undefined;
  ready: boolean;
  existing: boolean;
  needsRecreate: boolean;
  unavailable: boolean;
  perBot: boolean;
  perBotRuntimeUnsupported: boolean;
  headerReady: boolean;
  statusText: string;
  inventories: ReturnType<typeof useComputerInventories>;
  onRecheck: () => void;
  onWatch: () => void;
  onAct: (action: Action) => void;
  onEnsure: () => void;
  onReset: () => void;
  sharingFolder: boolean;
  onShareFolder: (folder: string | null) => void;
  onSavePolicy: (mode: Status["mode"], maxInstances: number) => void;
  onSaveIdleTimeout: (minutes: number) => Promise<void>;
  resources: { memoryGb: number; cpus: number };
  onSaveResources: (next: { memoryGb: number; cpus: number }) => Promise<void>;
}) {
  if (part === "main") {
    return (
      <>
        {orgBridge ? <OrgComputerSettings part="top" bridge={orgBridge} /> : <YourComputerCard />}
        {/* M-20261208-054, M-20261208-057, D-20261208-042: recovery, reset and Advanced share the Bots' computer card. */}
        <ComputerCareSettings
          part="main"
          after={<SubPageEntry id="computer.advanced" summary={t("settings.sub.computerAdvanced.summary")} />}
        />
      </>
    );
  }

  const {
    inventory,
    inventoryMax,
    inventoryLoading,
    inventoryError,
    inventoryUnavailableReason,
    deletingBotId,
    sharingBotId,
    shareBotFolder,
    bumpInventoryRefresh,
    cloudInventory,
    cloudConfigured,
    cloudLoading,
    cloudError,
    cloudUnavailableReason,
    cloudPending,
    bumpCloudRefresh,
    vpsInventory,
    vpsConfigured,
    vpsSshAlias,
    vpsLoading,
    vpsError,
    vpsUnavailableReason,
    vpsRemovingName,
    bumpVpsRefresh,
    deletePerBotVm,
    actOnCloudComputer,
    removeVpsComputer,
  } = inventories;

  const cloudCard = boatOn ? (
    <CloudComputersCard
      instances={cloudInventory}
      configured={cloudConfigured}
      loading={cloudLoading}
      pending={cloudPending}
      error={cloudError}
      unavailableReason={cloudUnavailableReason}
      onRefresh={() => bumpCloudRefresh()}
      onSleep={(instance) => void actOnCloudComputer("sleep", instance)}
      onDelete={(instance) => void actOnCloudComputer("delete", instance)}
    />
  ) : null;

  const vpsCard = vpsOn ? (
    <VpsComputersCard
      instances={vpsInventory}
      configured={vpsConfigured}
      sshAlias={vpsSshAlias}
      loading={vpsLoading}
      removingName={vpsRemovingName}
      error={vpsError}
      unavailableReason={vpsUnavailableReason}
      onRefresh={() => bumpVpsRefresh()}
      onRemove={(instance) => void removeVpsComputer(instance)}
    />
  ) : null;

  return (
    // M-20261208-060: keep the same gap between groups as on the Computer page.
    <div className="flex flex-col gap-3" data-computer-advanced="">
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">{announcement}</p>
      {orgBridge && (
        <OrgComputerSettings
          part="bots"
          bridge={orgBridge}
          localVmAllowed={storeState.config?.managedPolicy?.computers?.localVm !== false}
          botsExtra={<>{cloudCard}{vpsCard}</>}
        />
      )}

      {!orgBridge && manageComputers && (
      <SettingsGroup title={t("computer.group.where")} groupId="botsComputer">
        <div data-settings-card="computer.main">
          <DescribedRow
            label={t("vm.main.title")}
            rowId="localVm"
            description={(
              <span aria-live="polite" className="inline-flex flex-col gap-1" data-local-vm-ready={headerReady ? "yes" : "no"}>
                <span className="inline-flex items-center gap-1.5">
                  {loading ? <Loader2 size={11} className="animate-spin" aria-hidden="true" /> : headerReady ? <Check size={11} className="text-success" aria-hidden="true" /> : unavailable ? <AlertTriangle size={11} className="text-danger" aria-hidden="true" /> : <Circle size={7} aria-hidden="true" />}
                  {unavailable ? t("vm.inspectFailed") : statusText}
                </span>
              </span>
            )}
            below={(
              <>
                <LocalVmAutoStatus
                  auto={status?.auto ?? null}
                  perBot={perBot}
                  busy={autoBusy}
                  onEnsure={onEnsure}
                  onReset={onReset}
                />
                {error && <p role="alert" className="mt-2 text-[12px] leading-4 text-danger">{error}</p>}
              </>
            )}
          >
            <button
              type="button"
              onClick={onRecheck}
              disabled={loading || pending !== null}
              className="ui-button gap-1.5 disabled:opacity-40"
            >
              <RefreshCw size={12} aria-hidden="true" /> {t(unavailable ? "computer.vm.action.recheck" : "vm.main.recheck")}
            </button>
            {ready && !perBot && (
              <button type="button" onClick={onWatch} className="ui-button gap-1.5">
                <ExternalLink size={12} aria-hidden="true" /> {t("vm.main.watch")}
              </button>
            )}
          </DescribedRow>
          {status?.mode === "shared" && (
            <DescribedRow
              label={t("vm.sharedFolder.title")}
              rowId="localVmSharedFolder"
              description={<SharedFolderText folder={status.shared_folder ?? null} guestPath={status.shared_folder_guest_path ?? ""} />}
            >
              <SharedFolderControl folder={status.shared_folder ?? null} busy={sharingFolder} disabled={autoBusy} onSave={onShareFolder} />
            </DescribedRow>
          )}
        </div>
        {cloudCard}
        {vpsCard}
      </SettingsGroup>
      )}

      <ComputerCareSettings part="disk" />
      <ComputerBrowserSettings />

      {!orgBridge && manageComputers && <>
      <SettingsGroup advanced title={t("vm.isolation.title")} groupId="computerIsolation">
      <div data-settings-card="computer.isolation" className="flex flex-col gap-3 px-3.5 py-3">
        <p className="text-[12.5px] text-ink-secondary">{t("vm.isolation.subtitle")}</p>
        <div className="flex overflow-hidden rounded-lg border border-hairline/40">
          {(status?.organization ? ["shared"] as const : ["shared", "per-bot"] as const).map((mode, index) => (
            <button
              key={mode}
              type="button"
              disabled={!status || policyPending}
              onClick={() => onSavePolicy(mode, status?.max_instances ?? 2)}
              className={cn(
                "flex-1 px-3 py-2 text-[13px] disabled:opacity-50",
                index > 0 && "border-l border-hairline/40",
                status?.mode === mode ? "bg-control text-ink" : "text-ink-secondary hover:text-ink",
              )}
            >
              {mode === "shared" ? t("vm.isolation.shared") : t("vm.isolation.perBot")}
            </button>
          ))}
        </div>
        {/* The cap only applies to per-bot VMs; shared mode runs exactly one. */}
        {perBot && (
          <div className="mt-3 flex items-center justify-between gap-3">
            <div>
              <div className="text-[13px] text-ink">{t("vm.isolation.max")}</div>
              <div className="text-[11.5px] text-ink-secondary">{t("vm.isolation.maxDetail")}</div>
            </div>
            <PillSelect
              ariaLabel={t("vm.isolation.maxAria")}
              value={String(status?.max_instances ?? 2)}
              disabled={!status || policyPending}
              onChange={(next) => onSavePolicy(status?.mode ?? "shared", Number(next))}
              options={[1, 2, 3, 4, 5, 6, 7, 8].map((value) => ({ value: String(value), label: String(value) }))}
            />
          </div>
        )}
        <LocalVmIdleTimeoutSetting
          minutes={status ? Math.round(status.idle_timeout_ms / 60_000) : DEFAULT_LOCAL_VM_IDLE_TIMEOUT_MINUTES}
          disabled={!status || policyPending}
          onSave={onSaveIdleTimeout}
        />
        <LocalVmResourcesSetting
          memoryGb={resources.memoryGb}
          cpus={resources.cpus}
          disabled={policyPending}
          onSave={onSaveResources}
        />
        {policyPending && <div className="mt-2 flex items-center gap-1.5 text-[12px] text-ink-secondary"><Loader2 size={12} className="animate-spin" /> {t("vm.saving")}</div>}
      </div>
      </SettingsGroup>

      <SettingsGroup advanced title={t("vm.setup.title")} groupId="computerSetup">
        <div data-settings-card="computer.setup" className="flex flex-col gap-4 px-3.5 py-3">
          <p className="text-[12.5px] text-ink-secondary">{t("vm.setup.subtitle")}</p>
          <Step n={1} title={t("vm.setup.step1")} done={Boolean(status?.runtime)}>
            <div className="text-[13px] leading-relaxed text-ink-secondary">
              {t("vm.setup.step1Detail")}
            </div>
            {c?.install ? (
              <CommandLine command={c.install} />
            ) : (
              <a href="https://podman.io/docs/installation" target="_blank" rel="noreferrer" className="text-[13px] text-accent hover:underline">
                {t("vm.setup.podmanGuide")}
              </a>
            )}
          </Step>

          <Step
            n={2}
            title={
              status?.runtime && !status.daemonUp
                ? t("vm.setup.step2Open", { runtime: status.runtime })
                : t("vm.setup.step2")
            }
            done={Boolean(status?.daemonUp)}
          >
            {!status?.runtime ? null : c?.runtimeStart ? (
              <CommandLine command={c.runtimeStart} />
            ) : (
              <div className="text-[13px] text-ink-secondary">{t("vm.setup.step2Detail")}</div>
            )}
          </Step>

          <Step n={3} title={t("vm.setup.step3")} done={Boolean(status?.image)}>
            {status?.daemonUp && (
              <ActionButton action="pull" pending={pending} onClick={() => onAct("pull")}>{t("vm.setup.prepare")}</ActionButton>
            )}
            {c?.pull && <details className="text-[12px] text-ink-secondary"><summary className="cursor-pointer">{t("vm.setup.showPull")}</summary><div className="mt-2"><CommandLine command={c.pull} /></div></details>}
          </Step>

          <Step
            n={4}
            title={
              perBot
                ? t("vm.setup.step4PerBot")
                : needsRecreate
                  ? t("vm.setup.step4Recreate")
                  : t("vm.setup.step4")
            }
            done={!perBot && ready}
          >
            {perBot ? (
              <div className="text-[13px] leading-relaxed text-ink-secondary">
                {perBotRuntimeUnsupported
                  ? t("vm.setup.applePort")
                  : t("vm.setup.perBotHint")}
              </div>
            ) : needsRecreate ? (
              <>
                <div className="flex gap-2 text-[13px] text-warning">
                  <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                  <span>{status?.problem}</span>
                </div>
                {status?.image ? (
                  <ActionButton action="recreate" pending={pending} onClick={() => onAct("recreate")} danger>
                    <RotateCcw size={13} /> {t("vm.setup.recreate")}
                  </ActionButton>
                ) : (
                  <div className="text-[13px] text-ink-secondary">{t("vm.setup.prepareFirst")}</div>
                )}
              </>
            ) : status?.container === "stopped" ? (
              <>
                <p className="text-[13px] text-ink-secondary">{t(status.stop_reason === "idle" ? "vm.stopped.idle" : "vm.stopped.detail")}</p>
                <ActionButton action="start" pending={pending} onClick={() => onAct("start")}>{t("vm.setup.start")}</ActionButton>
              </>
            ) : status?.container === "running" ? (
              <div className="flex items-center gap-2 text-[13px] text-ink-secondary"><Loader2 size={13} className="animate-spin" /> {t("vm.setup.waiting")}</div>
            ) : status?.image ? (
              <>
                <ActionButton action="run" pending={pending} onClick={() => onAct("run")}>{t("vm.setup.start")}</ActionButton>
                <p className="text-[13px] leading-relaxed text-ink-secondary">{t("vm.setup.idleHint")}</p>
              </>
            ) : null}
            {c?.run && <details className="text-[12px] text-ink-secondary"><summary className="cursor-pointer">{t("vm.setup.showCommand")}</summary><div className="mt-2"><CommandLine command={c.run} /></div></details>}
          </Step>
        </div>
      </SettingsGroup>

      {perBot && (
        <LocalVmInventoryCard
          instances={inventory}
          maxInstances={inventoryMax || status?.max_instances || 2}
          loading={inventoryLoading}
          deletingBotId={deletingBotId}
          sharingBotId={sharingBotId}
          sharedFolderPath={status?.shared_folder_guest_path}
          onShareFolder={(instance, folder) => void shareBotFolder(instance, folder)}
          error={inventoryError}
          unavailableReason={inventoryUnavailableReason}
          onRefresh={() => bumpInventoryRefresh()}
          onDelete={(instance) => void deletePerBotVm(instance)}
        />
      )}

      <SettingsGroup advanced title={t("vm.safety.title")} groupId="computerSafety">
        <div data-settings-card="computer.safety" className="flex flex-col gap-3 px-3.5 py-3">
          <p className="text-[12.5px] text-ink-secondary">
            {perBot
              ? t("vm.safety.perBot", { path: status?.workspace_guest_path ?? "/home/cua/workspace" })
              : t("vm.safety.shared", { path: status?.workspace_guest_path ?? "/home/cua/workspace" })}
          </p>
          {existing && (
            <div className="flex flex-wrap gap-2">
              {status?.container === "running" && (
                <ActionButton action="stop" pending={pending} onClick={() => onAct("stop")}>
                  <Square size={12} /> {t("vm.safety.stop")}
                </ActionButton>
              )}
              <ActionButton action="remove" pending={pending} onClick={() => onAct("remove")} danger>
                <Trash2 size={12} /> {perBot ? t("vm.safety.deleteLegacy") : t("vm.safety.deleteVm")}
              </ActionButton>
            </div>
          )}
          <div className="break-all text-[11px] text-ink-secondary">
            {t("vm.safety.workspace", {
              path: status?.workspace_path ?? t("vm.safety.notCreated"),
              driver: status?.driver_version ?? "0.20.0",
              image: status?.image_ref ?? t("vm.safety.notPrepared"),
            })}
            {status?.base_image_ref ? <> · {t("vm.safety.baseImage", { image: status.base_image_ref })}</> : null}
          </div>
        </div>
      </SettingsGroup>
      </>}

    </div>
  );
}
