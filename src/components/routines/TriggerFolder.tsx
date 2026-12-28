import { useMemo, useState, type ReactNode } from "react";
import { Folder, Webhook } from "lucide-react";
import { t } from "@/lib/i18n";
import type { WebhookTrigger } from "@/lib/webhooks";
import { api, type Bot } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { usePiecePosition } from "../ui-customize/UiCustomizeMode";

/** Owned endpoints already appear as their routine. Only standalone triggers need a place. */
export function useFiledTriggers(query: string, hooks?: readonly WebhookTrigger[]) {
  const position = usePiecePosition("triggerFolders");
  return useMemo(() => {
    if (!hooks || position === "hidden") return [];
    const needle = query.trim().toLocaleLowerCase();
    return hooks.filter(hook => hook.folder && !hook.routineId &&
      [hook.name, hook.folder, hook.source?.type].some(value => value?.toLocaleLowerCase().includes(needle)));
  }, [hooks, query, position]);
}

function FolderSelect({ hook }: { hook: WebhookTrigger }) {
  const folders = useStoreSelector(state => state.routineFolders?.[hook.botId]);
  const dispatch = useStoreDispatch();
  const [busy, setBusy] = useState(false);
  if (hook.routineId || (!folders?.length && !hook.folder)) return null;
  const move = async (folder: string) => {
    setBusy(true);
    try {
      const { webhook } = await api<{ webhook: WebhookTrigger }>(`/api/webhooks/${hook.id}`, {
        method: "PATCH", body: JSON.stringify({ folder: folder || null }),
      });
      if ((webhook.folder ?? "") !== folder) throw new Error(t("routineFolders.failed"));
      dispatch({ type: "webhookPatched", webhook });
    } catch {
      dispatch({ type: "error", message: t("routineFolders.failed") });
    } finally {
      setBusy(false);
    }
  };
  return <label className="flex min-w-0 max-w-full items-center gap-1.5 text-[13px] text-ink-secondary">
    <Folder size={14} aria-hidden="true" className="shrink-0" />
    <select data-trigger-folder={hook.id} aria-label={`${t("routines.group.folder")} · ${hook.name}`}
      className="min-w-0 max-w-48 truncate rounded-md bg-card p-1 text-ink focus-visible:ring-2 focus-visible:ring-focus"
      disabled={busy} value={hook.folder ?? ""} onChange={event => void move(event.target.value)}>
      <option value="">{t("routines.group.noFolder")}</option>
      {folders?.map(name => <option key={name} value={name}>{name}</option>)}
    </select>
  </label>;
}

export function TriggerDetails({ hook, children }: { hook: WebhookTrigger; children: ReactNode }) {
  const position = usePiecePosition("triggerFolders");
  return <>
    {position === "start" && <FolderSelect hook={hook} />}
    {children}
    {position === "end" && <FolderSelect hook={hook} />}
  </>;
}

export function TriggerRows({ hooks, bots }: { hooks: readonly WebhookTrigger[]; bots: readonly Bot[] }) {
  const dispatch = useStoreDispatch();
  return hooks.map(hook => <div key={hook.id} role="row">
    <div role="cell" className="flex flex-wrap items-center gap-2 px-3 py-2 text-[13px] text-ink">
      <Webhook size={15} aria-hidden="true" className="text-ink-secondary" />
      <button type="button" data-open-trigger={hook.id} className="min-w-0 flex-1 truncate rounded text-left hover:underline focus-visible:ring-2 focus-visible:ring-focus"
        onClick={() => dispatch({ type: "showRoutines", section: "webhooks", triggerId: hook.id })}>
        {hook.name} · {bots.find(bot => bot.id === hook.botId)?.name}
      </button>
      <FolderSelect hook={hook} />
    </div>
  </div>);
}
