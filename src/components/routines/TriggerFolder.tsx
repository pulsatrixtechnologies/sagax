// Standalone webhooks and app triggers in the bots' routine folders (#10583):
// the folder select of a trigger, its row in a folder (the routines' own card
// row, or a row of the plain table), and what a folder holds in words. A
// trigger that a routine owns has no place of its own: its routine has one.
import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { Folder, Pause, Webhook } from "lucide-react";
import { useProfileLook } from "@/components/content-page";
import { CardRow } from "@/components/profile-card";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { typedSourceLabel } from "@/lib/trigger-source-label";
import type { WebhookTrigger } from "@/lib/webhooks";
import { api, type Bot } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { routineFolderKey } from "../../../shared/routine-folders";
import { usePiecePosition } from "../ui-customize/UiCustomizeMode";
import { COLUMNS } from "./RoutineTable";

const NONE: readonly WebhookTrigger[] = [];
const folderKey = (folder: string | null | undefined) => routineFolderKey(folder ?? "");
const byName = (a: WebhookTrigger, b: WebhookTrigger) => a.name.localeCompare(b.name);
const kindLabel = (hook: WebhookTrigger) => hook.source ? typedSourceLabel(hook.source.type) : t("routines.trigger.webhook");

/** The standalone triggers the folder view shows, filed or not. The search reads what it reads of a routine: the
 * name, the bot, what starts it and the folder. */
export function useFiledTriggers(query: string, bots: readonly Bot[], hooks?: readonly WebhookTrigger[]) {
  const position = usePiecePosition("triggerFolders");
  return useMemo(() => {
    if (!hooks || position === "hidden") return [];
    const needle = query.trim().toLowerCase();
    return hooks.filter((hook) => !hook.routineId
      && `${hook.name} ${bots.find((bot) => bot.id === hook.botId)?.name ?? ""} ${kindLabel(hook)} ${hook.folder ?? ""}`.toLowerCase().includes(needle)).sort(byName);
  }, [hooks, query, bots, position]);
}

/** Every filed standalone trigger the person has, whatever a search or a filter hides. None while Customize hides them. */
export function useAllFiledTriggers(): readonly WebhookTrigger[] {
  const position = usePiecePosition("triggerFolders");
  const hooks = useStoreSelector((state) => state.webhooks) ?? NONE;
  return useMemo(() => position === "hidden" ? NONE : hooks.filter((hook) => hook.folder && !hook.routineId).sort(byName), [hooks, position]);
}

/** What a folder holds, in words ("2 routines · 1 trigger"). Undefined without a trigger: the band counts routines itself. */
export function folderCountLabel(routines: number, triggers: number): string | undefined {
  if (!triggers) return undefined;
  return [
    routines === 0 ? null : routines === 1 ? t("routineCalendar.countOne") : t("routineCalendar.count", { count: routines }),
    triggers === 1 ? t("routineFolders.triggerCountOne") : t("routineFolders.triggerCount", { count: triggers }),
  ].filter(Boolean).join(" · ");
}

/** A move draws the trigger's row again in another folder, so the select that had the keyboard is gone. It goes to the
 * new one, or to the folder's header when that folder is folded; never away from a place the person went to since. */
function returnFocus(hook: WebhookTrigger) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    const select = [...document.querySelectorAll<HTMLElement>("[data-trigger-folder]")].find((node) => node.dataset.triggerFolder === hook.id);
    const block = [...document.querySelectorAll<HTMLElement>("[data-routine-group-folder]")].find((node) => folderKey(node.dataset.routineGroupFolder) === folderKey(hook.folder));
    (select ?? block?.querySelector<HTMLElement>("[data-group-toggle]"))?.focus();
  }));
}

// A successful move remounts the row in its new folder. Keep the queue and
// its feedback above the folder blocks, independently for each trigger.
function useTriggerMoves() {
  const dispatch = useStoreDispatch();
  const wanted = useRef(new Map<string, string>());
  const [status, setStatus] = useState(new Map<string, string | null>());
  const move = async (id: string, folder: string) => {
    const queue = wanted.current;
    const running = queue.has(id);
    queue.set(id, folder);
    setStatus(previous => new Map(previous).set(id, folder));
    if (running) return;
    let target: string;
    let failed: boolean;
    do {
      target = queue.get(id)!;
      try {
        const { webhook } = await api<{ webhook: WebhookTrigger }>(`/api/webhooks/${id}`, {
          method: "PATCH", body: JSON.stringify({ folder: target || null }),
        });
        // A server without trigger folders answers with the trigger unchanged.
        if (folderKey(webhook.folder) !== folderKey(target)) throw new Error("not filed");
        dispatch({ type: "webhookPatched", webhook });
        returnFocus(webhook);
        failed = false;
      } catch {
        failed = true;
      }
    } while (queue.get(id) !== target);
    queue.delete(id);
    setStatus(previous => {
      const next = new Map(previous);
      if (failed) next.set(id, null);
      else next.delete(id);
      return next;
    });
  };
  return { status, move };
}

const Moves = createContext<ReturnType<typeof useTriggerMoves> | null>(null);

export function TriggerMoves({ children }: { children: ReactNode }) {
  const moves = useTriggerMoves();
  return <Moves.Provider value={moves}>{children}</Moves.Provider>;
}

function FolderSelect({ hook, className }: { hook: WebhookTrigger; className?: string }) {
  const folders = useStoreSelector((state) => state.routineFolders?.[hook.botId]) ?? [];
  const local = useTriggerMoves();
  const { status, move } = useContext(Moves) ?? local;
  const saving = status.get(hook.id);
  const failed = saving === null;
  if (hook.routineId || (!folders.length && !hook.folder)) return null;
  // A folder renamed or added elsewhere may reach the trigger before the list.
  const names = hook.folder && !folders.some((name) => folderKey(name) === folderKey(hook.folder)) ? [...folders, hook.folder] : folders;
  return <div className={cn("flex min-w-0 max-w-full flex-col gap-1", className)}>
    <label className="flex min-w-0 max-w-full items-center gap-1.5 text-[13px] text-ink-secondary">
      <Folder size={14} aria-hidden="true" className="shrink-0" />
      <select data-trigger-folder={hook.id} aria-label={`${t("routines.group.folder")} · ${hook.name}`} aria-busy={typeof saving === "string" || undefined}
        className="w-48 min-w-0 truncate rounded-md bg-inset p-1 text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        value={saving ?? names.find((name) => folderKey(name) === folderKey(hook.folder)) ?? ""} onChange={(event) => void move(hook.id, event.target.value)}>
        <option value="">{t("routines.group.noFolder")}</option>
        {names.map((name) => <option key={name} value={name}>{name}</option>)}
      </select>
    </label>
    {failed && <p role="alert" className="text-[12px] leading-4 text-danger">{t("routineFolders.failed")}</p>}
  </div>;
}

export function TriggerDetails({ hook, children }: { hook: WebhookTrigger; children: ReactNode }) {
  const position = usePiecePosition("triggerFolders");
  return <>
    {position === "start" && <FolderSelect hook={hook} />}
    {children}
    {position === "end" && <FolderSelect hook={hook} />}
  </>;
}

/** A trigger as a row of the list its folder draws: the routines' card row, or the plain table's columns. Its name
 * opens it on the Webhooks page. The bot panel (`panel`) leaves out the bot it is already in and the select. */
export function TriggerRow({ hook, botName, panel = false }: { hook: WebhookTrigger; botName?: string; panel?: boolean }) {
  const dispatch = useStoreDispatch();
  const framed = useProfileLook();
  const compact = useInterfaceLayout().routineList === "compact";
  const open = () => dispatch({ type: "showRoutines", section: "webhooks", triggerId: hook.id });
  const paused = hook.enabled ? null : t("routineFolders.allPaused");
  const line = [kindLabel(hook), paused, botName].filter(Boolean).join(" · ");
  if (framed || panel) return <div role={panel ? undefined : "row"} data-filed-trigger={hook.id} className={cn("relative", compact && "[&_[data-bot-profile-state]]:text-[13px]")}>
    <div role={panel ? undefined : "cell"}>
      <CardRow rowId={hook.id} icon={paused && !compact ? <Pause /> : <Webhook />} label={hook.name} state={line} onOpen={open} meta={panel ? undefined : <FolderSelect hook={hook} />} />
    </div>
  </div>;
  const wide = "hidden min-w-0 text-[12px] leading-4 text-ink-secondary @[44rem]/routines:block";
  return <div role="row" data-filed-trigger={hook.id} className={cn("relative grid items-center border-b border-hairline/40 py-2.5 hover:bg-hover", COLUMNS.bot)}>
    <div role="cell" className="flex min-w-0 [grid-area:1/1/auto/4] @[44rem]/routines:[grid-area:auto]">
      <button type="button" data-card-row-open="" onClick={open} className="min-w-0 break-words text-left text-[13px] font-medium leading-[18px] text-ink after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-accent/60">{hook.name}</button>
    </div>
    <div role="cell" title={line} className="min-w-0 truncate text-[12px] leading-4 text-ink-secondary [grid-area:2/1/auto/4] @[44rem]/routines:hidden">{line}</div>
    <div role="cell" className={wide}>{botName}</div>
    <div role="cell" className={wide}>{[kindLabel(hook), paused].filter(Boolean).join(" · ")}</div>
    <div role="cell" className="relative z-10 flex min-w-0 [grid-area:3/1/auto/4] @[44rem]/routines:justify-end @[44rem]/routines:[grid-area:auto/4/auto/-1]"><FolderSelect hook={hook} /></div>
  </div>;
}
