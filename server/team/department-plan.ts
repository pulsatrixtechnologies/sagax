import { projectSectionTree, mapSectionKeys, type SectionParents } from "../../shared/section-tree.ts";
import { createHash } from "node:crypto";
import { isReservedSectionName, validPersonalSectionName } from "../../shared/personal-sections.ts";
import type { DepartmentPlan } from "../../shared/team-setup.ts";

export interface DepartmentState {
  rows: Array<{ name: string; items: string[]; teamId?: string }>;
  registry?: ReturnType<typeof import("../rooms/section-context.ts").departmentRegistry>;
  tree?: SectionParents;
  collapsed?: string[];
  order?: string[];
  grants?: Array<[string, string[]]>;
  /** Solo: a device moved or nested departments by hand since the last plan. */
  edited?: true;
}
/** The bot and conversation a plan comes from, when that is the bot's only
 * active work: a rename never waits for the turn that asks for it. */
export interface ProposingTurn { botId: string; threadId: string }

export function isProposingRoom(room: {
  busyBotId?: string | null; threadId?: string; tasks?: ReadonlyArray<{ threadId: string }>;
}, turn?: ProposingTurn): boolean {
  return Boolean(turn && room.busyBotId === turn.botId &&
    (room.threadId === turn.threadId || room.tasks?.some(task => task.threadId === turn.threadId)));
}

export interface DepartmentUndo {
  before: DepartmentState;
  revision: string;
  owner: string;
  renames: DepartmentPlan["renameTeams"];
}
/** The one rule for "the departments changed", on a solo and an organization
 * server. Folding is not a change: an undo keeps what is folded. */
export const revision = ({ collapsed: _folded, ...state }: DepartmentState) => createHash("sha256").update(JSON.stringify(state)).digest("hex");

export function projectDepartments(before: DepartmentState, plan: DepartmentPlan, fail: (message: string) => never): DepartmentState {
  const names = new Set(before.rows.map(row => row.name));
  const rename = new Map<string, string>();
  const targets = new Set<string>();
  for (const { from, to } of plan.renameTeams) {
    if (!validPersonalSectionName(to) || isReservedSectionName(to) || !names.has(from) || rename.has(from) || names.has(to) || targets.has(to)) fail("Use distinct existing departments and unused new names");
    rename.set(from, to);
    targets.add(to);
  }
  const removed = new Set(plan.deleteEmptyTeams);
  if (removed.size !== plan.deleteEmptyTeams.length) fail("Duplicate department removal");
  for (const name of removed) {
    const row = before.rows.find(item => item.name === name);
    if (!row || row.items.length || rename.has(name)) fail("Only empty departments outside the rename list can be removed");
  }
  const rows = before.rows.filter(row => !removed.has(row.name)).map(row => ({ ...row, name: rename.get(row.name) ?? row.name }));
  const rank = new Map(plan.sectionOrder.map((name, index) => [name, index]));
  if (rank.size !== plan.sectionOrder.length || rows.filter(row => rank.has(row.name)).length !== rank.size) {
    fail("List each department once using its final name");
  }
  rows.sort((a, b) => (rank.get(a.name) ?? rank.size) - (rank.get(b.name) ?? rank.size));
  const next: DepartmentState = { rows };
  if (before.registry) {
    const records = new Map(before.registry.map(row => [rename.get(row.name) ?? row.name, row]));
    next.registry = rows.map(({ name }) => ({ ...records.get(name)!, name }));
  }
  if (before.grants) next.grants = before.grants.map(([id, grants]) => [id, grants.filter(name => !removed.has(name)).map(name => rename.get(name) ?? name)]);
  if (before.tree) next.tree = projectSectionTree(before.tree, plan);
  if (before.collapsed) next.collapsed = mapSectionKeys(before.collapsed, plan);
  if (before.order) {
    const positions = rows.map(row => "section:" + row.name);
    next.order = before.order.flatMap(key => key.startsWith("section:") ? positions.splice(0, 1) : [key]).concat(positions);
  }
  return next;
}
