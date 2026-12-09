/** The operations this version of Sagax knows how to build. Changes to the
 * mapping's effects must change its revision so publication reviews them. */
export const PAGE_ACTIONS = {
  updateTimeNote: { resource: "time/entries", field: "notes", mapping: 1 },
  renameTicket: { resource: "service/tickets", field: "summary", mapping: 1 },
} as const;

export type PageActionName = keyof typeof PAGE_ACTIONS;
export interface PageAction {
  name: PageActionName;
  label: string;
  connector: "perspicax";
  tool: "cw_psa_write";
  operation: "update";
  resource: "time/entries" | "service/tickets";
  targets: number[];
  fields: Record<string, "string">;
  precondition: "expect";
}

export function actionObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function pageActionId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function parsePageActions(value: unknown): PageAction[] | null {
  if (!Array.isArray(value)) return null;
  const actions = new Map<PageActionName, PageAction>();
  for (const item of value) {
    const entry = actionObject(item);
    if (!entry || Object.keys(entry).length !== 9 || typeof entry.name !== "string" || !Object.hasOwn(PAGE_ACTIONS, entry.name)) return null;
    const name = entry.name as PageActionName;
    const mapping = PAGE_ACTIONS[name];
    const fields = actionObject(entry.fields);
    if (actions.has(name) || typeof entry.label !== "string" || !entry.label.trim() || entry.label.length > 120
      || entry.connector !== "perspicax" || entry.tool !== "cw_psa_write" || entry.operation !== "update"
      || entry.resource !== mapping.resource || entry.precondition !== "expect"
      || !fields || Object.keys(fields).length !== 1 || fields[mapping.field] !== "string"
      || !Array.isArray(entry.targets) || !entry.targets.length || !entry.targets.every(pageActionId)) return null;
    actions.set(name, {
      name, label: entry.label.trim(), connector: "perspicax", tool: "cw_psa_write", operation: "update",
      resource: mapping.resource, targets: [...new Set<number>(entry.targets)].sort((a, b) => a - b),
      fields: { [mapping.field]: "string" }, precondition: "expect",
    });
  }
  return [...actions.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function effect(action: PageAction) {
  const { name, connector, tool, operation, resource, fields, precondition } = action;
  return [name, connector, tool, operation, resource, fields, precondition, PAGE_ACTIONS[name].mapping];
}

export function pageActionScope(actions: readonly PageAction[]): string {
  return JSON.stringify(actions.map((action) => [effect(action), action.targets]));
}

export function pageActionsAdded(next: readonly PageAction[], before: readonly PageAction[]): PageAction[] {
  return next.filter((action) => {
    const existing = before.find((entry) => entry.name === action.name);
    if (!existing || JSON.stringify(effect(existing)) !== JSON.stringify(effect(action))) return true;
    const targets = new Set(existing.targets);
    return action.targets.some((id) => !targets.has(id));
  });
}

export interface PageActionInput {
  rowId: number;
  values: Record<string, string>;
  expected: Record<string, string | null>;
  requestId: string;
}

export interface PageActionResult {
  requestId: string;
  state: "pending" | "accepted" | "refused" | "conflict" | "unknown";
  reason?: string;
  message?: string;
  current?: string | null;
}

export const PAGE_ACTION_REQUEST_ID = /^[\w-]{16,80}$/;
