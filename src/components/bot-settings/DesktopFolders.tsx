import { useEffect, useState } from "react";
import { ChevronDown, Folder, FolderPlus, Monitor } from "lucide-react";
import { PANEL_CARD, PANEL_LABEL } from "@/lib/grouped-card";
import { t } from "@/lib/i18n";
import { SettingsChoiceBlocks } from "../settings/SettingsChoiceBlocks";
import { PILL, PLAIN_FIELD, PRIMARY_PILL } from "../SettingsPrimitives";
import { computerInventoryRequest, jsonPostRequest, requestSharedFolder } from "../LocalComputerSection.tsx-parts/inventoryApi";

import type { LocalVmInventoryPayload, Status } from "../LocalComputerSection.tsx-parts/types";

type Desktop = { id: string; name: string };
type Share = { folder: string; access: "read" | "edit" };
const ENGINES: Record<string, string> = { docker: "Docker", podman: "Podman", container: "Apple container" };
type Change = { folder: string; change: Share["access"] | "remove" };
const selectClass = "min-h-11 min-w-0 max-w-full appearance-none rounded-lg border border-hairline bg-transparent pl-2 pr-6 text-[13px] text-ink";
const arrow = <ChevronDown aria-hidden size={12} className="pointer-events-none absolute right-2 text-ink-secondary" />;

function confirmed(status: Status) {
  if (!status.daemonUp || !Array.isArray(status.shared_folders)
    || (!status.shared_folder_retry && status.container !== "missing" && status.persistence !== "durable")) throw new Error();
  return status.shared_folders;
}

export function DesktopFolders({ bot }: { bot: Desktop }) {
  const [choices, setChoices] = useState<Desktop[]>([]);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const response = await fetch(...computerInventoryRequest("status", signal));
      if (!response.ok) return;
      const status: Status = await response.json();
      if (!status.daemonUp) return;
      if (status.mode === "shared") {
        if (!signal.aborted && status.shared_folders) setChoices([{ id: "", name: t("place.view.vm.short") }]);
      } else if (status.mode === "per-bot") {
        const inventory = await fetch(...computerInventoryRequest("local-vms", signal));
        if (!inventory.ok) return;
        const { instances }: LocalVmInventoryPayload = await inventory.json();
        if (signal.aborted) return;
        setChoices([{ id: bot.id, name: bot.name }, ...instances.filter(row => row.managed && row.botId !== bot.id)
          .map(row => ({ id: row.botId, name: row.name }))]);
        setSelected(bot.id);
      }
    }
    void load().catch(() => { if (!signal.aborted) setChoices([]); });
    return () => controller.abort();
  }, [bot.id, bot.name]);
  const desktop = choices.find(row => row.id === selected);
  if (!desktop) return null;
  return (
    <section data-desktop-folders="" className="flex min-w-0 flex-col gap-3" aria-busy={busy}>
      <div className="flex items-center justify-between gap-2">
        <SettingsChoiceBlocks zoneId="desktopFolderControls" items={{
          heading: <h2 className={PANEL_LABEL}>{t("desktopFolders.title")}</h2>,
          desktop: <label className="relative flex max-w-[50%] items-center">
          <Monitor size={16} aria-hidden className="pointer-events-none absolute left-2" />
          <select aria-label={t("place.view.vm.short")} disabled={busy} className={selectClass + " pl-7!"} value={selected}
            onChange={event => setSelected(event.target.value)}>
            {choices.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>{arrow}
        </label>,
        }} />
      </div>
      <FolderList key={desktop.id} desktop={desktop} busy={busy} setBusy={setBusy} />
    </section>
  );
}

function FolderList({ desktop, busy, setBusy }: { desktop: Desktop; busy: boolean; setBusy: (value: boolean) => void }) {
  const url = desktop.id ? `/api/bots/${encodeURIComponent(desktop.id)}/local-computer` : "/api/local-computer";
  const [rows, setRows] = useState<Share[]>();
  const [failed, setFailed] = useState<Change>();
  // The change the desktop itself still waits for: failed is that one.
  const [waiting, setWaiting] = useState(false);
  /** The engines it waits for, and why the last request was refused. */
  const [engines, setEngines] = useState<string[]>([]);
  const [refused, setRefused] = useState<string>();
  const [unknown, setUnknown] = useState(false);
  const [path, setPath] = useState<string>();
  const [reload, setReload] = useState(0);
  /** Keep what the desktop still waits for in view, whatever a reply said. */
  function show(status: Status, otherwise?: (rows: Share[]) => Change | undefined) {
    const actual = confirmed(status);
    setRows(actual);
    const retry = status.shared_folder_retry;
    setWaiting(!!retry);
    setEngines(retry?.engines ?? []);
    setFailed(retry ? { folder: retry.folder, change: retry.change } : otherwise?.(actual));
    setUnknown(false);
  }
  useEffect(() => {
    const controller = new AbortController();
    setRows(undefined);
    setFailed(undefined);
    setRefused(undefined);
    setUnknown(false);
    void requestSharedFolder([url, { signal: controller.signal, cache: "no-store" }])
      .then(status => show(status as Status))
      .catch(() => { if (!controller.signal.aborted) setUnknown(true); });
    return () => controller.abort();
  }, [url, reload]);

  async function save(action: Change) {
    setBusy(true);
    setRefused(undefined);
    try {
      const result = await requestSharedFolder(jsonPostRequest(url + "/shared-folder", action));
      show(result as Status);
    } catch (error) {
      setRefused((error as { localized?: string }).localized);
      // A lost reply can mean the change succeeded. Read back before saying it failed.
      try {
        show(await requestSharedFolder([url, { cache: "no-store" }]) as Status, actual => {
          const current = actual.find(row => row.folder === action.folder);
          return (action.change === "remove" ? !current : current?.access === action.change) ? undefined : action;
        });
      } catch {
        setFailed(action);
        setUnknown(true);
      }
    } finally {
      setBusy(false);
    }
  }
  async function pick() {
    if (!window.ogb?.pickFolder && path === undefined) return setPath("");
    const folder = path?.trim() ?? await window.ogb?.pickFolder?.().catch(() => undefined);
    if (!folder) return;
    setPath(undefined);
    if (!rows?.some(row => row.folder === folder)) await save({ folder, change: "read" });
  }
  if (unknown) return <div role="alert" className={PANEL_LABEL}>{t("desktopFolders.unknown")} <button type="button" className={PILL} disabled={busy}
    onClick={() => void (failed && failed.change !== "edit" && rows?.some(row => row.folder === failed.folder) ? save(failed) : setReload(n => n + 1))}>{t("chat.retry")}</button></div>;
  if (!rows) return null;
  const pending = failed && !waiting && !rows.some(row => row.folder === failed.folder) && failed.change !== "remove" ? failed : undefined;
  const visible: Share[] = pending ? [...rows, { folder: pending.folder, access: pending.change === "edit" ? "edit" : "read" }] : rows;
  // A withdrawal still to confirm: retried beside whatever else the person shares.
  const withdrawing = waiting && failed && failed.change !== "edit" ? failed : undefined;
  const cause = refused ?? (engines.length ? t("desktopFolders.waitingEngines", { engines: engines.map(engine => ENGINES[engine] ?? engine).join(", ") }) : t("desktopFolders.retryEnds"));
  const message = !failed ? null
    : withdrawing ? `${t("desktopFolders.withdrawing", { folder: withdrawing.folder })} ${cause}`
    : waiting ? t("desktopFolders.chooseAgain", { folder: failed.folder })
    : t(pending ? "desktopFolders.failed" : "vm.sharedFolder.error");
  return <>
    {!rows.length && <p className="text-[14px] text-ink-secondary">{t("desktopFolders.empty", { name: desktop.name })}</p>}
    <div className={PANEL_CARD + " gap-3 p-3 text-[13px] empty:hidden"}>
      <SettingsChoiceBlocks zoneId="desktopFolderControls" items={{
        folders: visible.length ? visible.map(({ folder, access }) => {
          const parts = folder.split(/[\\/]/).filter(Boolean);
          const name = parts.pop();
          const draft = pending?.folder === folder;
          return <div key={folder} className="flex min-w-0 flex-col gap-3">
            <div className="flex items-center gap-2.5" title={folder}>
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-hairline text-ink-secondary"><Folder size={16} /></span>
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <p className="text-[14px] font-medium text-ink">{name}</p>
                <p className="text-[12px] text-ink-secondary">{parts.slice(-2).join(" · ")}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SettingsChoiceBlocks zoneId="desktopFolderControls" items={{
                permission: <label className="relative flex max-w-full items-center">
                <select aria-label={folder} className={selectClass} value={access} disabled={busy} onChange={event => {
                  const change = event.target.value === "edit" ? "edit" : "read";
                  if (draft) setFailed({ folder, change });
                  else void save({ folder, change });
                }}>
                  <option value="read">{t("remoteSession.readOnlyState")}</option>
                  <option value="edit">{t("desktopFolders.edit")}</option>
                </select>{arrow}
              </label>,
                revoke: draft ? null : <button type="button" disabled={busy} className={PILL + " text-danger min-h-11!"} onClick={() => void save({ folder, change: "remove" })}>{t("botProfile.share.remove")}</button>,
              }} />
            </div>
          </div>;
        }) : null,
        shareFolder: <>
          {message && <p role="alert" className="rounded-xl border border-hairline px-3 py-2.5 text-danger [overflow-wrap:anywhere]">{message}</p>}
          {path !== undefined && <input aria-label={t("vm.sharedFolder.placeholder")} placeholder={t("vm.sharedFolder.placeholder")} className={PLAIN_FIELD} value={path} onChange={event => setPath(event.target.value)} />}
          <div className="flex flex-wrap gap-2">
            {withdrawing && <button type="button" data-folder-retry="" className={PILL + " min-h-11!"} disabled={busy} onClick={() => void save(withdrawing)}>{t("chat.retry")}</button>}
            <button type="button" data-share-folder="" className={PRIMARY_PILL + " flex-1 gap-1.5 min-h-11!"} disabled={busy}
              onClick={() => void (failed && !withdrawing ? save(failed) : pick())}>
              <FolderPlus size={16} aria-hidden />{t(waiting && !withdrawing ? "desktopFolders.allowEdit" : failed && !withdrawing ? "chat.retry" : rows.length ? "desktopFolders.another" : "desktopFolders.add")}
            </button>
          </div>
        </>,
      }} />
    </div>
  </>;
}
