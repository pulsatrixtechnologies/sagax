// A folder is a name; each bot keeps its own. What reaches one folder across
// the person's bots (moved out of RoutineGroupedTable.tsx so the grouped
// table's folder band and My profile's "⋯" folder entries share it, #6181):
// which routines and bots a folder action touches, the rename, the delete with
// its Undo for every bot, the restore, and the names to choose from.
import { postFolderAction } from "@/lib/routine-folder-actions";
import { t } from "@/lib/i18n";
import type { Routine } from "@/lib/routines";
import type { Action } from "@/state/store";
import { orderedRoutineFolders, routineFolderKey, type RoutineFolderUndo } from "../../shared/routine-folders";

type FolderOrders = Readonly<Record<string, readonly string[]>> | undefined;

/** The person's own bots only: a routine of another person's bot, shown in a wider scope, is never theirs to change. */
export function ownsRoutine(routine: Routine, bots: ReadonlyArray<{ id: string }>, viewerId: string | null | undefined): boolean {
  return routine.canEdit !== false && bots.some((bot) => bot.id === routine.botId)
    && !(routine.owner?.id && viewerId && routine.owner.id.toLowerCase() !== viewerId.toLowerCase());
}

/** Every routine of this folder the person owns (not only the rows a search or a filter shows), and the person's bots
 * that have the folder: those with a routine in it, and those whose folder list names it (an empty one). */
export function folderReach(folder: string, routines: readonly Routine[], bots: ReadonlyArray<{ id: string }>, folderOrders: FolderOrders, own: (routine: Routine) => boolean): { scope: Routine[]; botIds: string[] } {
  const key = routineFolderKey(folder);
  const scope = [...new Map(routines.filter((routine) => routine.folder && routineFolderKey(routine.folder) === key && own(routine)).map((routine) => [routine.id, routine])).values()];
  const botIds = [...new Set([
    ...scope.map((routine) => routine.botId),
    ...bots.filter((bot) => (folderOrders?.[bot.id] ?? []).some((name) => routineFolderKey(name) === key)).map((bot) => bot.id),
  ])];
  return { scope, botIds };
}

/** The folders of the person's own bots, each name once: the ones their folder lists keep, then any a routine names. */
export function personFolders(routines: readonly Routine[], bots: ReadonlyArray<{ id: string }>, folderOrders: FolderOrders, own: (routine: Routine) => boolean): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (name: string | undefined) => {
    if (!name || seen.has(routineFolderKey(name))) return;
    seen.add(routineFolderKey(name));
    out.push(name);
  };
  for (const bot of bots) for (const name of folderOrders?.[bot.id] ?? []) add(name);
  for (const routine of routines) if (own(routine)) add(routine.folder);
  return out;
}

export async function renameFolderAcrossBots(dispatch: (action: Action) => void, botIds: readonly string[], from: string, to: string): Promise<void> {
  for (const botId of botIds) await postFolderAction(dispatch, { action: "rename", botId, from, to });
}

/** Deletes the folder in each bot that has it; the routines go back to the list. Returns one Undo per bot it reached. */
export async function deleteFolderAcrossBots(dispatch: (action: Action) => void, folder: string, reach: { scope: readonly Routine[]; botIds: readonly string[] }, folderOrders: FolderOrders, allRoutines: readonly Routine[]): Promise<RoutineFolderUndo[]> {
  const done: RoutineFolderUndo[] = [];
  for (const botId of reach.botIds) {
    const snapshot: RoutineFolderUndo = { botId, folders: orderedRoutineFolders(folderOrders?.[botId] ?? [], allRoutines.filter((routine) => routine.botId === botId)),
      routines: reach.scope.filter((routine) => routine.botId === botId).map((routine) => ({ id: routine.id, name: routine.name, folder: routine.folder })) };
    const result = await postFolderAction(dispatch, { action: "delete", botId, name: folder });
    if (result.ok) done.push(result.answer.undo ?? snapshot);
  }
  return done;
}

/** What a delete says: triggers left without a folder are named too. */
export function deletedFolderText(name: string, undos: readonly RoutineFolderUndo[]): string {
  return t(undos.some((undo) => undo.triggers?.ids.length) ? "routineFolders.deletedWithTriggers" : "routineFolders.deleted", { name });
}

/** One Undo for every bot a delete or a sort reached. True when all of them went back. */
export async function restoreFolders(dispatch: (action: Action) => void, undos: readonly RoutineFolderUndo[]): Promise<boolean> {
  const answers = await Promise.all(undos.map((snapshot) => postFolderAction(dispatch, { action: "restore", botId: snapshot.botId, undo: snapshot })));
  return answers.every((answer) => answer.ok);
}
