import { actionObject, PAGE_ACTIONS, type PageAction, type PageActionInput, type PageActionResult } from "../../shared/page-actions.ts";
import { redactSecretsInText } from "../redact.ts";
import { apiIdsOf } from "../perspicax/perspicax-mcp-helpers.ts";
import type { PerspicaxRoutineSession, PerspicaxToolAnswer } from "../perspicax/perspicax-mcp.ts";

export const PAGE_ACTION_QUERY = "cw_psa_query";
const resourceOf = (action: PageAction) => action.resource.replace("/", ".");

export function pageActionWriteArgs(action: PageAction, input: PageActionInput) {
  return { resource: resourceOf(action), action: action.operation, id: input.rowId, set: input.values, expect: input.expected };
}

function propertyOf(session: PerspicaxRoutineSession, tool: string, name: string) {
  return actionObject(actionObject(session.schemas.get(tool)?.properties)?.[name]);
}

export function pageActionServed(session: PerspicaxRoutineSession, action: PageAction, write: boolean): boolean {
  const tool = write ? action.tool : PAGE_ACTION_QUERY;
  if (!session.tools.has(tool)) return false;
  const resource = propertyOf(session, tool, "resource");
  if (!resource || (Array.isArray(resource.enum) && !resource.enum.includes(resourceOf(action)))) return false;
  if (!propertyOf(session, tool, "id")) return false;
  if (!write) return Boolean(propertyOf(session, tool, "fields"));
  const operation = propertyOf(session, tool, "action");
  return Boolean(operation && (!Array.isArray(operation.enum) || operation.enum.includes(action.operation))
    && propertyOf(session, tool, "set") && propertyOf(session, tool, "expect"));
}

export async function checkPageActionCatalog(session: PerspicaxRoutineSession, actions: readonly PageAction[]): Promise<boolean> {
  const listing = await session.callExact("api_list", {});
  if (!listing.ok || listing.isError) return false;
  const apis = apiIdsOf(listing.value);
  return actions.every((action) => apis.has(action.name === "renameTicket" ? "cw_psa_service" : "cw_psa_time")
    && pageActionServed(session, action, false) && pageActionServed(session, action, true));
}

export type ConfirmPageAction = (message: string) => Promise<"allow" | "deny" | "timeout">;

// The page and the reader get a code from this fixed list, never the product's
// or the transport's own text; the text stays in the server log, redacted.
const PRODUCT_REASONS = new Set(["not_found", "params_invalid", "forbidden", "unauthorized", "conflict", "rate_limited", "timeout", "validation_failed"]);

function resultError(answer: PerspicaxToolAnswer) {
  if (!answer.ok) {
    console.warn(`[page-actions] transport ${answer.code}: ${redactSecretsInText(answer.error).slice(0, 500)}`);
    return { reason: answer.code };
  }
  const value = actionObject(answer.value);
  const first = Array.isArray(value?.results) ? actionObject(value.results[0]) : null;
  const error = actionObject(first?.error) ?? actionObject(value?.error) ?? value;
  const code = typeof error?.code === "string" ? error.code : "";
  if (typeof error?.message === "string") console.warn(`[page-actions] product ${code.slice(0, 60) || "error"}: ${redactSecretsInText(error.message).slice(0, 500)}`);
  return { reason: PRODUCT_REASONS.has(code) ? code : "connector_refused" };
}

export async function readPageActionRow(session: PerspicaxRoutineSession, action: PageAction, id: number) {
  const field = PAGE_ACTIONS[action.name].field;
  const answer = await session.callExact(PAGE_ACTION_QUERY, { resource: resourceOf(action), id, fields: ["id", field] });
  if (!answer.ok || answer.isError) return { ok: false as const, ...resultError(answer) };
  const items = actionObject(answer.value)?.items;
  const record = Array.isArray(items) && items.length === 1 ? actionObject(items[0]) : null;
  const value = record?.[field] ?? null;
  if (record?.id !== id || (typeof value !== "string" && value !== null)) return { ok: false as const, reason: "record_unavailable" };
  return { ok: true as const, rowId: id, expected: { [field]: value }, current: value };
}

export async function writePageActionRow(session: PerspicaxRoutineSession, action: PageAction, input: PageActionInput, confirm?: ConfirmPageAction): Promise<PageActionResult> {
  const { requestId } = input;
  const field = PAGE_ACTIONS[action.name].field;
  const args = pageActionWriteArgs(action, input);
  let answer = await session.callExact(action.tool, args);
  const preview = answer.ok && !answer.isError ? actionObject(answer.value) : null;
  if (preview?.needs_confirmation === true && preview.sent === false && typeof preview.preview === "string") {
    const decision = await confirm?.(preview.preview);
    if (decision !== "allow") return { requestId, state: "refused", reason: decision === "timeout" ? "approval_expired" : "declined" };
    answer = await session.callExact(action.tool, { ...args, confirm: true });
  }
  if (!answer.ok) {
    const state = answer.code === "profile_not_mounted" ? "refused" : "unknown";
    return { requestId, state, ...resultError(answer) };
  }
  const result = actionObject(answer.value);
  const mismatches = actionObject(result?.details)?.mismatches;
  if (answer.isError && Array.isArray(mismatches)) {
    const current = mismatches.map(actionObject).find((entry) => entry?.field === field)?.actual;
    return { requestId, state: "conflict", reason: "expected_changed", ...(current === null || typeof current === "string" ? { current } : {}) };
  }
  const entry = Array.isArray(result?.results) ? actionObject(result.results[0]) : null;
  if (answer.isError || result?.ok === false) return { requestId, state: "refused", ...resultError(answer) };
  if (result?.ok !== true || result.needs_confirmation === true || entry?.id !== input.rowId) return { requestId, state: "unknown", reason: "unconfirmed_response" };
  const current = actionObject(entry.body)?.[field];
  if (typeof current === "string" && current === input.values[field]) return { requestId, state: "accepted", current };
  if (entry.sent === false && input.values[field] === input.expected[field]) return { requestId, state: "accepted", current: input.values[field] };
  // Some successful responses omit the updated row. Read it without a second write.
  const read = await readPageActionRow(session, action, input.rowId);
  return read.ok && read.current === input.values[field]
    ? { requestId, state: "accepted", current: read.current }
    : { requestId, state: "unknown", reason: "unconfirmed_value", ...(read.ok ? { current: read.current } : {}) };
}
