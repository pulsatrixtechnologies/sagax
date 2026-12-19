/** One job: a bot's routine folders and outcomes, the person's grouping of
 * their routines (2026-10-28 and #4098). Pure move out of
 * server/routines/routines.ts (#5799), no behaviour change; the name rules
 * stay in shared/routine-folders.ts and shared/outcome-records.ts. */
import { randomUUID } from "node:crypto";

import { cloneRoutine, type Routine } from "./routine-shape.ts";
import {
  canonicalRoutineFolder,
  cleanRoutineFolder,
  orderedRoutineFolders,
  routineFolderKey,
  routinePrefixPlan,
  ROUTINE_FOLDERS_PER_BOT,
  type RoutineFolderUndo,
} from "../../shared/routine-folders.ts";
import {
  cleanOutcomeId,
  cleanOutcomeName,
  cleanOutcomeNote,
  orderedOutcomeRecords,
  OUTCOMES_PER_BOT,
  type OutcomeRecord,
} from "../../shared/outcome-records.ts";

/** A routine the caller described wrongly (no room for a room goal, no
 * name, a target that no longer exists): a 400, not a server fault. */
export class RoutineInputError extends Error {
  readonly status = 400;
}

export interface RoutineFolderResult {
  folders: string[];
  routines: Routine[];
  undo?: RoutineFolderUndo;
}

/** The wire copy of a routine: its stored clone minus the server-private
 * library stamp (routineWithHealth drops it; packageStamps() reads it). */
export function visibleRoutine(routine: Routine): Routine {
  const { installedPackage: _installedPackage, ...visible } = cloneRoutine(routine);
  return visible;
}

/** What the grouping actions of the manager need from it: the routines,
 * their folder order and outcomes, the current time, the wire, and one
 * atomic write with rollback. Every member is the manager's own. */
export interface RoutineGroupingHost {
  readonly routines: Routine[];
  readonly folderOrder: Map<string, string[]>;
  readonly outcomesByBot: Map<string, OutcomeRecord[]>;
  now(): number;
  emit?(payload: Record<string, unknown>): void;
  assertWritable(): void;
  commitMutation(mutate: () => void, rollback?: () => void): void;
  emitRoutine(routine: Routine): void;
  routineWithHealth(routine: Routine): Routine;
}

export class RoutineGroupingActions {
  private readonly host: RoutineGroupingHost;
  constructor(host: RoutineGroupingHost) { this.host = host; }

  private botRoutines(botId: string): Routine[] {
    return this.host.routines.filter((routine) => routine.botId === botId);
  }

  // ── routine folders (2026-10-28, shared/routine-folders.ts) ─────────────

  /** A bot's folders in order: its saved order, then any folder a routine
   * names that the order does not. */
  foldersOf(botId: string): string[] {
    return orderedRoutineFolders(this.host.folderOrder.get(botId) ?? [], this.botRoutines(botId));
  }

  /** Every bot's folders in order, for the listing. */
  listFolders(): Record<string, string[]> {
    const botIds = new Set([...this.host.folderOrder.keys(), ...this.host.routines.flatMap((routine) => routine.folder ? [routine.botId] : [])]);
    const out: Record<string, string[]> = {};
    for (const botId of botIds) {
      const folders = this.foldersOf(botId);
      if (folders.length) out[botId] = folders;
    }
    return out;
  }

  /** The spelling to store for a folder the caller named: the bot's own one
   * whatever the case, or a new one while the bot has room for it. */
  admitFolder(botId: string, name: string): string {
    const folders = this.foldersOf(botId);
    const canonical = canonicalRoutineFolder(folders, name);
    if (canonical === name && !folders.some((existing) => routineFolderKey(existing) === routineFolderKey(name)) && folders.length >= ROUTINE_FOLDERS_PER_BOT) {
      throw new RoutineInputError(`A bot keeps at most ${ROUTINE_FOLDERS_PER_BOT} routine folders`);
    }
    return canonical;
  }

  /** Write down a bot's folder order as it now is (a new folder goes last).
   * True when it changed. */
  settleFolders(botId: string): boolean {
    const before = this.host.folderOrder.get(botId) ?? [];
    const after = this.foldersOf(botId);
    if (JSON.stringify(before) === JSON.stringify(after)) return false;
    if (after.length) this.host.folderOrder.set(botId, after);
    else this.host.folderOrder.delete(botId);
    return true;
  }

  /** Tell every client of a bot's folders (also after a routine create or
   * edit moved them). */
  emitFolders(botId: string) {
    this.host.emit?.({ kind: "routine.folders", botId, folders: this.foldersOf(botId) });
  }

  private folderNamed(botId: string, name: string): string | null {
    const key = routineFolderKey(cleanRoutineFolder(name) ?? "");
    return this.foldersOf(botId).find((folder) => routineFolderKey(folder) === key) ?? null;
  }

  /** One folder change: apply it in one write, then tell every client. */
  private folderChange(botId: string, mutate: () => Routine[], undo?: RoutineFolderUndo): RoutineFolderResult {
    this.host.assertWritable();
    let changed: Routine[] = [];
    let foldersChanged = false;
    this.host.commitMutation(() => {
      changed = mutate();
      foldersChanged = this.settleFolders(botId);
    });
    for (const routine of changed) this.host.emitRoutine(routine);
    if (foldersChanged) this.emitFolders(botId);
    return { folders: this.foldersOf(botId), routines: changed.map((routine) => this.host.routineWithHealth(routine)), ...(undo ? { undo } : {}) };
  }

  /** An empty folder at the end of the bot's order (or the one it has). */
  createFolder(botId: string, name: string): RoutineFolderResult {
    const clean = cleanRoutineFolder(name);
    if (!clean) throw new RoutineInputError("Give the folder a name");
    const folder = this.admitFolder(botId, clean);
    return this.folderChange(botId, () => {
      const order = this.foldersOf(botId);
      if (!order.includes(folder)) this.host.folderOrder.set(botId, [...order, folder]);
      return [];
    });
  }

  /** Rename a folder in place. Renamed onto another folder of the bot, the
   * two become one, in the other's place. Null when there is no such folder. */
  renameFolder(botId: string, from: string, to: string): RoutineFolderResult | null {
    const current = this.folderNamed(botId, from);
    if (!current) return null;
    const clean = cleanRoutineFolder(to);
    if (!clean) throw new RoutineInputError("Give the folder a name");
    const other = this.foldersOf(botId).find((folder) => folder !== current && routineFolderKey(folder) === routineFolderKey(clean));
    const target = other ?? clean;
    return this.folderChange(botId, () => {
      const order = this.foldersOf(botId);
      this.host.folderOrder.set(botId, other ? order.filter((folder) => folder !== current) : order.map((folder) => folder === current ? target : folder));
      const moved = this.botRoutines(botId).filter((routine) => routine.folder !== undefined && routineFolderKey(routine.folder) === routineFolderKey(current));
      for (const routine of moved) routine.folder = target;
      return moved;
    });
  }

  /** Remove a folder: its routines go back to no folder; none is deleted. */
  deleteFolder(botId: string, name: string): RoutineFolderResult | null {
    const current = this.folderNamed(botId, name);
    if (!current) return null;
    return this.folderChange(botId, () => {
      const moved = this.botRoutines(botId).filter((routine) => routine.folder !== undefined && routineFolderKey(routine.folder) === routineFolderKey(current));
      for (const routine of moved) delete routine.folder;
      this.host.folderOrder.set(botId, this.foldersOf(botId).filter((folder) => folder !== current));
      return moved;
    });
  }

  /** The person's order. Names the bot does not have are ignored; folders
   * left out keep their place after the named ones. */
  reorderFolders(botId: string, order: readonly string[]): RoutineFolderResult {
    return this.folderChange(botId, () => {
      const folders = this.foldersOf(botId);
      const named = order.flatMap((name) => {
        const key = routineFolderKey(cleanRoutineFolder(name) ?? "");
        const found = folders.find((folder) => routineFolderKey(folder) === key);
        return found ? [found] : [];
      });
      this.host.folderOrder.set(botId, orderedRoutineFolders([...named, ...folders], []));
      return [];
    });
  }

  /** Put routines of this bot in a folder (made at the end when new), or in
   * none (null). Ids of another bot's routines are refused. */
  moveToFolder(botId: string, routineIds: readonly string[], folder: string | null): RoutineFolderResult {
    const routines = routineIds.map((id) => this.host.routines.find((routine) => routine.id === id && routine.botId === botId));
    if (routines.some((routine) => !routine)) throw Object.assign(new RoutineInputError("no such routine"), { status: 404 });
    const clean = folder === null ? undefined : cleanRoutineFolder(folder);
    if (folder !== null && !clean) throw new RoutineInputError("Give the folder a name");
    const target = clean ? this.admitFolder(botId, clean) : undefined;
    return this.folderChange(botId, () => {
      const moved = (routines as Routine[]).filter((routine) => routine.folder !== target);
      for (const routine of moved) {
        if (target) routine.folder = target;
        else delete routine.folder;
      }
      return moved;
    });
  }

  /** Sort by prefix: each routine in no folder whose name starts with
   * "[X]" goes in folder X and loses the prefix. Only when the person asks;
   * the answer carries what Undo (restoreFolders) puts back. */
  sortByPrefix(botId: string): RoutineFolderResult {
    // Oldest first: "[Daily]" and a later "[daily]" become the folder as the
    // person first spelled it.
    const plan = routinePrefixPlan([...this.botRoutines(botId)].reverse().sort((a, b) => a.createdAt - b.createdAt));
    if (!plan.length) return { folders: this.foldersOf(botId), routines: [] };
    const undo: RoutineFolderUndo = {
      botId,
      folders: this.foldersOf(botId),
      routines: plan.map(({ id }) => {
        const routine = this.host.routines.find((candidate) => candidate.id === id)!;
        return { id, name: routine.name, ...(routine.folder ? { folder: routine.folder } : {}) };
      }),
    };
    for (const step of plan) this.admitFolder(botId, step.folder);
    const at = this.host.now();
    return this.folderChange(botId, () => plan.map((step) => {
      const routine = this.host.routines.find((candidate) => candidate.id === step.id)!;
      routine.folder = canonicalRoutineFolder(this.foldersOf(botId), step.folder);
      routine.name = step.name.slice(0, 80);
      routine.updatedAt = Math.max(at, routine.updatedAt + 1);
      return routine;
    }), undo);
  }

  /** Undo of a folder action: names, folders and the order as they were.
   * Routines deleted or moved to another bot since are left alone. */
  restoreFolders(botId: string, undo: RoutineFolderUndo): RoutineFolderResult {
    const at = this.host.now();
    return this.folderChange(botId, () => {
      const changed: Routine[] = [];
      for (const entry of undo.routines) {
        const routine = this.host.routines.find((candidate) => candidate.id === entry.id && candidate.botId === botId);
        if (!routine) continue;
        const name = String(entry.name ?? "").trim().slice(0, 80);
        const folder = cleanRoutineFolder(entry.folder);
        if (name && name !== routine.name) {
          routine.name = name;
          routine.updatedAt = Math.max(at, routine.updatedAt + 1);
        }
        if (folder) routine.folder = folder;
        else delete routine.folder;
        changed.push(routine);
      }
      const saved = undo.folders.flatMap((name) => {
        const folder = cleanRoutineFolder(name);
        return folder ? [folder] : [];
      });
      // The order as it was, minus a folder Sort by prefix made that nothing
      // is in any more.
      const used = new Set(this.botRoutines(botId).flatMap((routine) => routine.folder ? [routineFolderKey(routine.folder)] : []));
      const kept = orderedRoutineFolders(saved, this.botRoutines(botId)).filter((folder, index) => index < saved.length || used.has(routineFolderKey(folder)));
      this.host.folderOrder.set(botId, kept.slice(0, ROUTINE_FOLDERS_PER_BOT));
      return changed;
    });
  }

  // ── routine outcomes (#4098, shared/outcome-records.ts) ─────────────────

  /** A bot's stored outcomes in the person's order. */
  outcomesOf(botId: string): OutcomeRecord[] {
    return orderedOutcomeRecords(this.host.outcomesByBot.get(botId) ?? [], this.botRoutines(botId), this.host.now());
  }

  /** Every bot's outcomes in order, for the listing. */
  listOutcomes(): Record<string, OutcomeRecord[]> {
    const botIds = new Set([
      ...this.host.outcomesByBot.keys(),
      ...this.host.routines.flatMap((routine) => routine.outcome ? [routine.botId] : []),
    ]);
    const out: Record<string, OutcomeRecord[]> = {};
    for (const botId of botIds) {
      const outcomes = this.outcomesOf(botId);
      if (outcomes.length) out[botId] = outcomes;
    }
    return out;
  }

  admitOutcome(botId: string, id: string): string {
    const clean = cleanOutcomeId(id);
    if (!clean) throw new RoutineInputError("Give the outcome an id");
    const known = this.outcomesOf(botId).find((record) => record.id === clean);
    if (!known) throw new RoutineInputError("no such outcome");
    return known.id;
  }

  private emitOutcomes(botId: string) {
    this.host.emit?.({ kind: "routine.outcomes", botId, outcomes: this.outcomesOf(botId) });
  }

  private outcomeChange(botId: string, mutate: () => Routine[]): { outcomes: OutcomeRecord[]; routines: Routine[] } {
    this.host.assertWritable();
    let changed: Routine[] = [];
    this.host.commitMutation(() => {
      changed = mutate();
      const saved = this.host.outcomesByBot.get(botId) ?? [];
      if (saved.length) this.host.outcomesByBot.set(botId, saved);
      else this.host.outcomesByBot.delete(botId);
    });
    for (const routine of changed) this.host.emitRoutine(routine);
    this.emitOutcomes(botId);
    return { outcomes: this.outcomesOf(botId), routines: changed.map((routine) => this.host.routineWithHealth(routine)) };
  }

  createOutcome(botId: string, name: string, note?: string): { outcomes: OutcomeRecord[]; routines: Routine[] } {
    const clean = cleanOutcomeName(name);
    if (!clean) throw new RoutineInputError("Give the outcome a name");
    const cleanedNote = cleanOutcomeNote(note);
    if ((this.host.outcomesByBot.get(botId) ?? []).length >= OUTCOMES_PER_BOT) {
      throw new RoutineInputError(`A bot keeps at most ${OUTCOMES_PER_BOT} outcomes`);
    }
    const at = this.host.now();
    const record: OutcomeRecord = {
      id: randomUUID(),
      name: clean,
      ...(cleanedNote ? { note: cleanedNote } : {}),
      createdAt: at,
      updatedAt: at,
    };
    return this.outcomeChange(botId, () => {
      this.host.outcomesByBot.set(botId, [...(this.host.outcomesByBot.get(botId) ?? []), record]);
      return [];
    });
  }

  renameOutcome(botId: string, id: string, name: string): { outcomes: OutcomeRecord[]; routines: Routine[] } | null {
    const current = this.outcomesOf(botId).find((record) => record.id === id);
    if (!current || !(this.host.outcomesByBot.get(botId) ?? []).some((record) => record.id === id)) return null;
    const clean = cleanOutcomeName(name);
    if (!clean) throw new RoutineInputError("Give the outcome a name");
    const at = this.host.now();
    return this.outcomeChange(botId, () => {
      this.host.outcomesByBot.set(botId, (this.host.outcomesByBot.get(botId) ?? []).map((record) =>
        record.id === id ? { ...record, name: clean, updatedAt: at } : record));
      return [];
    });
  }

  noteOutcome(botId: string, id: string, note: string | null): { outcomes: OutcomeRecord[]; routines: Routine[] } | null {
    if (!(this.host.outcomesByBot.get(botId) ?? []).some((record) => record.id === id)) return null;
    const cleaned = note === null ? undefined : cleanOutcomeNote(note);
    if (note !== null && !cleaned) throw new RoutineInputError("Give the outcome a note, or clear it");
    const at = this.host.now();
    return this.outcomeChange(botId, () => {
      this.host.outcomesByBot.set(botId, (this.host.outcomesByBot.get(botId) ?? []).map((record) => {
        if (record.id !== id) return record;
        const next = { ...record, updatedAt: at };
        if (cleaned) next.note = cleaned;
        else delete next.note;
        return next;
      }));
      return [];
    });
  }

  reorderOutcomes(botId: string, order: readonly string[]): { outcomes: OutcomeRecord[]; routines: Routine[] } {
    return this.outcomeChange(botId, () => {
      const saved = this.host.outcomesByBot.get(botId) ?? [];
      const byId = new Map(saved.map((record) => [record.id, record]));
      const named = order.flatMap((id) => {
        const found = byId.get(id);
        if (!found) return [];
        byId.delete(id);
        return [found];
      });
      this.host.outcomesByBot.set(botId, [...named, ...byId.values()]);
      return [];
    });
  }

  moveToOutcome(botId: string, routineIds: readonly string[], outcome: string | null): { outcomes: OutcomeRecord[]; routines: Routine[] } {
    const routines = routineIds.map((id) => this.host.routines.find((candidate) => candidate.id === id && candidate.botId === botId));
    if (routines.some((routine) => !routine)) throw Object.assign(new RoutineInputError("no such routine"), { status: 404 });
    const target = outcome === null ? undefined : this.admitOutcome(botId, outcome);
    const at = this.host.now();
    return this.outcomeChange(botId, () => {
      const changed: Routine[] = [];
      for (const routine of routines) {
        if (!routine) continue;
        if (target) routine.outcome = target;
        else delete routine.outcome;
        routine.updatedAt = Math.max(at, routine.updatedAt + 1);
        changed.push(routine);
      }
      return changed;
    });
  }

  deleteOutcome(botId: string, id: string): { outcomes: OutcomeRecord[]; routines: Routine[] } | null {
    if (!(this.host.outcomesByBot.get(botId) ?? []).some((record) => record.id === id)) return null;
    const at = this.host.now();
    return this.outcomeChange(botId, () => {
      const moved = this.botRoutines(botId).filter((routine) => routine.outcome === id);
      for (const routine of moved) {
        delete routine.outcome;
        routine.updatedAt = Math.max(at, routine.updatedAt + 1);
      }
      this.host.outcomesByBot.set(botId, (this.host.outcomesByBot.get(botId) ?? []).filter((record) => record.id !== id));
      return moved;
    });
  }
}
