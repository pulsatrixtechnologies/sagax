import type { CwPermission } from "../../shared/perspicax-roles.ts";
import { isObject } from "./mcp-relay-protocol.ts";

/** #2960 (QA 0.8.67 G1): a list of tickets or boards across boards, the only
 * read whose answer depends on the boards a role sees. Not one record (a
 * ticket by id), not a sub-resource (a ticket's notes, a board's statuses,
 * with or without `parent`), not a list already narrowed to one board. */
const BOARD_LISTS = new Set(["service/tickets", "service/boards", "project/tickets"]);
const BOARD_LIST_TOOLS = new Set(["cw_psa_find_tickets", "cw_psa_find_project_tickets"]);
export function boardListRead(name: string, args: Record<string, unknown>): boolean {
  const tool = name.replace(/_{2,}/g, "_");
  if (tool === "cw_psa_get_ticket") return false;
  if (typeof args.id === "number" || (typeof args.id === "string" && args.id.trim() !== "")) return false;
  if (args.parent !== undefined && args.parent !== null && args.parent !== "") return false;
  for (const key of ["board", "boardId", "board_id"]) {
    const value = args[key];
    if (typeof value === "number" || (typeof value === "string" && value.trim() !== "") || isObject(value)) return false;
  }
  const conditions = [args.conditions, args.where, args.filter].filter((value): value is string => typeof value === "string").join(" ");
  if (/\bboard\s*\/\s*(id|name)\s*(=|in\b)/i.test(conditions)) return false;
  const resource = [args.resource, args.path, args.endpoint].find((value): value is string => typeof value === "string" && value.trim() !== "");
  if (resource === undefined) return BOARD_LIST_TOOLS.has(tool);
  const path = resource.trim().toLowerCase().replace(/\./g, "/").replace(/^\/+|\/+$/g, "").replace(/\?.*$/, "");
  return BOARD_LISTS.has(path);
}

/** #3062: how many records a list answer holds: the vendor's `total` (or
 * `count`) when it gives one, else the length of its items. Undefined: not a
 * list answer Sagax can compare. */
export function listSizeOf(body: unknown): number | undefined {
  if (!isObject(body) || !isObject(body.result) || body.result.isError === true) return undefined;
  const result = body.result;
  const sizeOf = (value: unknown): number | undefined => {
    if (Array.isArray(value)) return value.length;
    if (!isObject(value)) return undefined;
    for (const key of ["total", "count", "totalCount"]) {
      const number = value[key];
      if (typeof number === "number" && Number.isFinite(number)) return number;
    }
    for (const key of ["items", "results", "data"]) {
      if (Array.isArray(value[key])) return (value[key] as unknown[]).length;
    }
    return undefined;
  };
  const structured = sizeOf(result.structuredContent);
  if (structured !== undefined) return structured;
  for (const part of Array.isArray(result.content) ? result.content : []) {
    if (!isObject(part) || part.type !== "text" || typeof part.text !== "string") continue;
    try {
      const size = sizeOf(JSON.parse(part.text));
      if (size !== undefined) return size;
    } catch { /* not JSON */ }
  }
  return undefined;
}

/** #4838: the permission path of a holiday calendar read (schedule/holidays,
 * schedule/holidayLists). */
export function holidayRead(path: string): boolean {
  return /^schedule\/(?:holidaylists|holidays)(?:\/|$)/i.test(path);
}

/** #3694: the permission a refused call needs, named only when the
 * permission table knows its path; never built from the resource string. */
export function missingPermission(permission: CwPermission): string {
  if (permission.module) return `Missing permission: ${permission.module} > ${permission.func}${permission.path ? ` (${permission.path})` : ""}, ${permission.operation}.`;
  if (permission.path) return `The resource ${permission.path} is not known; the vendor's answer says what refused it.`;
  return "The vendor's answer says what refused it.";
}

/** Incident 2026-11-19 (D-20261119-055): the one line a routine that acts
 * as a role gets when a write would leave under another identity. `now`: the
 * identity the connection has instead ("" when the role is named but did
 * not take). */
export function routineRoleWriteStop(role: string, now: string): string {
  const where = now ? `this connection acts as ${now}, not as ${role}` : `the role ${role} could not be taken for this run (the person the routine runs as may not hold it, or it lapsed)`;
  return `STOP: not written. This routine writes only as ${role}, and ${where}. Nothing was sent under another identity. Stop this run now and say in one line that it wrote nothing because ${role} was not available; do not retry this write under another role or as the person.`;
}

/** #3694 (rule d7-403-switch-role): what a bot may still do after the STOP
 * of one refused write. */
export const WRITE_STOP_NEXT = "Tell the person. Send this write again only when the person asks for it: it needs a role that holds that permission (the person decides, by a saved rule or a card) or an administrator of the vendor who gives it. Everything else goes on: other calls, and switching roles (identity_switch, clear included) for other work, are fine.";
