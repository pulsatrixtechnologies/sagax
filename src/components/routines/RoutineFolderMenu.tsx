// The folder entries of My profile's Routines "⋯" menu (#6181; the approved
// mock-up version 12): New folder…, Rename a folder…, Delete a folder… and
// Sort by prefix. A folder is a name each bot keeps: New asks which bot keeps
// it when the person has several; Rename and Delete ask which folder, then
// reach it in every one of the person's bots that has it (the grouped table's
// folder band does the same, src/lib/routine-folders-across-bots.ts). A delete
// and a sort say so above the list with one Undo. An entry that cannot apply
// is left out: no folder to rename, no "[Prefix]" title to sort, a server
// without folders.
import { ChevronLeft, Folder, FolderInput, FolderPlus, Pencil, Trash2 } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

import { BotAvatar } from "@/components/Avatar";
import { PageMenuItem } from "@/components/content-page";
import { MENU_ROW, MenuDivider } from "@/components/menu-look";
import { t } from "@/lib/i18n";
import { postFolderAction } from "@/lib/routine-folder-actions";
import { deletedFolderText, deleteFolderAcrossBots, folderReach, ownsRoutine, personFolders, renameFolderAcrossBots, restoreFolders } from "@/lib/routine-folders-across-bots";
import { answerRoutinePrefixOffer } from "@/lib/routine-folder-prefs";
import type { Routine } from "@/lib/routines";
import { useServerFeature } from "@/lib/server-features";
import type { Bot } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import type { RoutineFolderUndo } from "../../../shared/routine-folders";
import { canSortRoutinesByPrefix, FolderNameInput, FolderNotices } from "./RoutineFolders";

type Step =
  | null
  | { kind: "new"; botId?: string }
  | { kind: "rename"; folder?: string }
  | { kind: "delete" };

export function useRoutineFolderMenu({ routines, bots, viewerId, onCreated }: {
  /** Every routine of the person, before any filter: a folder action reaches all of a bot's routines. */
  routines: readonly Routine[];
  /** The person's own bots. */
  bots: readonly Bot[];
  viewerId: string | null;
  /** A folder was created: the list shows it (an empty folder is a block of the folder grouping only). */
  onCreated: () => void;
}) {
  const dispatch = useStoreDispatch();
  const folderOrders = useStoreSelector((state) => state.routineFolders);
  // "unknown" (a server from before the feature list) offers folders; the first answer settles it.
  const supported = useServerFeature("routineFolders") !== "no";
  const own = useCallback((routine: Routine) => ownsRoutine(routine, bots, viewerId), [bots, viewerId]);
  const folders = useMemo(() => personFolders(routines, bots, folderOrders, own), [routines, bots, folderOrders, own]);
  const sortable = useMemo(() => bots.filter((bot) => canSortRoutinesByPrefix(routines.filter((routine) => routine.botId === bot.id && own(routine)), supported)), [bots, routines, own, supported]);
  const [step, setStep] = useState<Step>(null);
  const [notice, setNotice] = useState<{ text: string; undos: RoutineFolderUndo[] } | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async (botId: string, name: string) => {
    const result = await postFolderAction(dispatch, { action: "create", botId, name });
    if (result.ok) onCreated();
    return result.ok;
  };
  const rename = async (folder: string, to: string) => {
    await renameFolderAcrossBots(dispatch, folderReach(folder, routines, bots, folderOrders, own).botIds, folder, to);
  };
  const remove = async (folder: string) => {
    const undos = await deleteFolderAcrossBots(dispatch, folder, folderReach(folder, routines, bots, folderOrders, own), folderOrders, routines);
    if (undos.length) setNotice({ text: deletedFolderText(folder, undos), undos });
  };
  const sortByPrefix = async () => {
    const undos: RoutineFolderUndo[] = [];
    let sorted = 0;
    for (const bot of sortable) {
      const result = await postFolderAction(dispatch, { action: "sort-by-prefix", botId: bot.id });
      // Marked seen only when it worked: a failure, or a server without the route, leaves the offer where it was.
      if (!result.ok) continue;
      answerRoutinePrefixOffer(bot.id);
      sorted += result.answer.routines.length;
      if (result.answer.undo) undos.push(result.answer.undo);
    }
    if (undos.length) setNotice({ text: t("routineFolders.sorted", { count: sorted, folders: undos.length }), undos });
  };
  const undo = async () => {
    if (!notice) return;
    setBusy(true);
    try {
      if (await restoreFolders(dispatch, notice.undos)) setNotice(null);
    } finally { setBusy(false); }
  };
  return { bots, supported, folders, sortable, step, setStep, notice, setNotice, busy, create, rename, remove, sortByPrefix, undo };
}

export type RoutineFolderMenuControl = ReturnType<typeof useRoutineFolderMenu>;

/** Whether the menu has a folder entry to show at all. */
export function routineFolderMenuShown(control: RoutineFolderMenuControl): boolean {
  return control.bots.length > 0 && (control.supported || control.folders.length > 0 || control.sortable.length > 0);
}

/** The entries, or the step one of them opened: which bot, which folder, the name. `close` closes the page's menu. */
export function RoutineFolderMenuItems({ control, close }: { control: RoutineFolderMenuControl; close: () => void }) {
  const { bots, supported, folders, sortable, step, setStep } = control;
  const done = () => { setStep(null); close(); };
  const back = (label: string) => <>
    <PageMenuItem icon={ChevronLeft} data-routine-folder-back="" onClick={() => setStep(null)}>{label}</PageMenuItem>
    <MenuDivider />
  </>;
  if (step?.kind === "new") {
    const botId = step.botId ?? (bots.length === 1 ? bots[0]!.id : undefined);
    if (!botId) return <div role="group" aria-label={t("routines.group.newFolderBot")} data-routine-folder-step="new-bot">
      {back(t("routines.group.newFolderBot"))}
      {bots.map((bot) => <button key={bot.id} type="button" role="menuitem" data-routine-folder-bot={bot.id} onClick={() => setStep({ kind: "new", botId: bot.id })}
        className={MENU_ROW}><BotAvatar bot={bot} size={16} animated={false} /><span className="min-w-0 truncate">{bot.name}</span></button>)}
    </div>;
    return <div data-routine-folder-step="new-name">
      <FolderNameInput label={t("routineFolders.newFolderLabel")} onCancel={() => setStep(null)} onSave={async (name) => { if (await control.create(botId, name)) done(); }} />
    </div>;
  }
  if (step?.kind === "rename" && step.folder !== undefined) {
    const folder = step.folder;
    return <div data-routine-folder-step="rename-name">
      <FolderNameInput initial={folder} label={t("routineFolders.renameLabel")} onCancel={() => setStep(null)} onSave={async (to) => { await control.rename(folder, to); done(); }} />
    </div>;
  }
  if (step?.kind === "rename" || step?.kind === "delete") {
    const removing = step.kind === "delete";
    return <div role="group" aria-label={t(removing ? "routinesProfile.deleteFolder" : "routinesProfile.renameFolder")} data-routine-folder-step={step.kind}>
      {back(t(removing ? "routinesProfile.deleteFolder" : "routinesProfile.renameFolder"))}
      {folders.map((folder) => <PageMenuItem key={folder} icon={removing ? Trash2 : Folder} danger={removing} data-routine-folder-pick={folder}
        onClick={() => { if (removing) { done(); void control.remove(folder); } else setStep({ kind: "rename", folder }); }}><span className="min-w-0 truncate">{folder}</span></PageMenuItem>)}
    </div>;
  }
  return <>
    {supported && <PageMenuItem icon={FolderPlus} data-routine-folder-entry="new" onClick={() => setStep({ kind: "new" })}>{t("routineFolders.newFolder")}</PageMenuItem>}
    {folders.length > 0 && <PageMenuItem icon={Pencil} data-routine-folder-entry="rename" onClick={() => setStep({ kind: "rename" })}>{t("routinesProfile.renameFolder")}</PageMenuItem>}
    {folders.length > 0 && <PageMenuItem icon={Trash2} data-routine-folder-entry="delete" onClick={() => setStep({ kind: "delete" })}>{t("routinesProfile.deleteFolder")}</PageMenuItem>}
    {sortable.length > 0 && <PageMenuItem icon={FolderInput} data-routine-folder-entry="sort" onClick={() => { close(); void control.sortByPrefix(); }}>{t("routineFolders.offerSort")}</PageMenuItem>}
  </>;
}

/** What a delete or a sort did, with its one Undo for every bot it reached. */
export function RoutineFolderMenuNotice({ control }: { control: RoutineFolderMenuControl }) {
  const { notice } = control;
  if (!notice) return null;
  return <FolderNotices serverNote={false} setServerNote={() => {}} notice={{ text: notice.text, undo: notice.undos[0]! }} setNotice={(next) => { if (!next) control.setNotice(null); }} busy={control.busy} undo={control.undo}
    showOffer={false} offerCount={0} offerFolders={0} sortByPrefix={async () => {}} dismissOffer={() => {}} />;
}
