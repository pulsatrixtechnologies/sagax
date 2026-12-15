import { isGuid } from "@/lib/record-card-format";
import { parseFacts, parseLines, textOf, viewOf } from "@/lib/record-plugin-views";
import type { ViewFact } from "@/lib/record-plugin-views";
import { validRecordId } from "../../../../shared/record-cards";

export const PROJECT_ROW_CAP = 100;
export const PROJECT_TASK_CAP = 25;
export const PROJECT_PAGE_CAP = 20;

export const PROJECT_SECTIONS = ["view", "phases", "tickets", "schedule"] as const;
export type ProjectSection = (typeof PROJECT_SECTIONS)[number];

export interface ProjectBudget {
  board: string;
  hours: ViewFact[];
  money: ViewFact[];
  billing: string;
  progress: string;
  share?: number;
}

interface ProjectWork {
  id: string;
  name: string;
  status: string;
  hours: ViewFact[];
}

export interface ProjectPhase extends ProjectWork {
  parent?: string;
  start?: string;
  end?: string;
}

interface ProjectTask {
  id: string;
  name: string;
  done: boolean;
}

export interface ProjectTicket extends ProjectWork {
  phase?: string;
  assigned: string[];
  tasks: ProjectTask[];
  tasksOmitted: number;
}

export interface ProjectBooking {
  id: string;
  name: string;
  who: string;
  start: string;
  end?: string;
}

type Raw = Record<string, unknown>;

const label = (value: unknown): string => {
  const name = textOf(value, 400);
  return isGuid(name) ? "" : name;
};

const idOf = (value: unknown): string | undefined => validRecordId(value) ? value : undefined;

const dateOf = (value: unknown): string | undefined => {
  const iso = textOf(value, 64);
  return /^\d{4}-\d{2}-\d{2}(T|$)/.test(iso) && Number.isFinite(Date.parse(iso)) ? iso : undefined;
};

export function omittedRows(total: unknown, retained: number): number {
  return typeof total === "number" && Number.isSafeInteger(total) ? Math.max(0, total - retained) : 0;
}

export function parseProjectBudget(raw: unknown): ProjectBudget | undefined {
  const view = viewOf(raw);
  if (!view) return undefined;
  const share = typeof view.share === "number" && Number.isFinite(view.share) ? Math.min(100, Math.max(0, view.share)) : undefined;
  return {
    board: label(view.board),
    hours: parseFacts(view.hours),
    money: parseFacts(view.money),
    billing: label(view.billing),
    progress: label(view.progress),
    share,
  };
}

function work(row: Raw): ProjectWork | null {
  const id = idOf(row.id);
  const name = label(row.name);
  return id && name ? { id, name, status: label(row.status), hours: parseFacts(row.hours) } : null;
}

export function parseProjectPhases(raw: unknown): ProjectPhase[] {
  return parseLines(raw, (row) => {
    const phase = work(row);
    return phase && { ...phase, parent: idOf(row.parent), start: dateOf(row.start), end: dateOf(row.end) };
  });
}

function parseTask(row: Raw): ProjectTask | null {
  const id = idOf(row.id);
  const name = label(row.name);
  return id && name && typeof row.done === "boolean" ? { id, name, done: row.done } : null;
}

export function parseProjectTickets(raw: unknown): ProjectTicket[] {
  return parseLines(raw, (row) => {
    const ticket = work(row);
    if (!ticket) return null;
    const tasks = parseLines({ lines: row.tasks }, parseTask).slice(0, PROJECT_TASK_CAP);
    const assigned = Array.isArray(row.assigned) ? row.assigned.map(label).filter(Boolean) : [];
    const total = Array.isArray(row.tasks) ? row.tasks.length : 0;
    return {
      ...ticket, phase: idOf(row.phase), assigned, tasks,
      tasksOmitted: Math.max(omittedRows(row.tasks_total, tasks.length), total - tasks.length),
    };
  });
}

export function parseProjectSchedule(raw: unknown): ProjectBooking[] {
  return parseLines(raw, (row) => {
    const id = idOf(row.id);
    const start = dateOf(row.start);
    return id && start ? { id, start, name: label(row.name), who: label(row.who), end: dateOf(row.end) } : null;
  });
}

export interface PhaseNode { phase: ProjectPhase; children: PhaseNode[] }

function createsCycle(phase: ProjectPhase, phases: Map<string, PhaseNode>): boolean {
  const visited = new Set([phase.id]);
  let parent = phase.parent;
  while (parent) {
    if (visited.has(parent)) return true;
    visited.add(parent);
    parent = phases.get(parent)?.phase.parent;
  }
  return false;
}

export function projectTree(phases: ProjectPhase[], tickets: ProjectTicket[]) {
  const nodes = new Map(phases.map((phase): [string, PhaseNode] => [phase.id, { phase, children: [] }]));
  const roots: PhaseNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.phase.parent && nodes.get(node.phase.parent);
    if (parent && !createsCycle(node.phase, nodes)) parent.children.push(node);
    else roots.push(node);
  }
  const grouped = new Map<string | undefined, ProjectTicket[]>();
  for (const ticket of tickets) {
    const key = ticket.phase && nodes.has(ticket.phase) ? ticket.phase : undefined;
    const rows = grouped.get(key) ?? [];
    rows.push(ticket);
    grouped.set(key, rows);
  }
  return { roots, grouped };
}
