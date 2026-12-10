import { actionObject, PAGE_ACTION_REQUEST_ID, PAGE_ACTIONS, pageActionId, type PageActionInput, type PageActionResult } from "../../shared/page-actions.ts";
import { PAGE_CAP_LIMITS } from "../../shared/page-capabilities.ts";
import { actionConsentValid } from "../pages/page-action-consent.ts";
import { PageActionExecutor, pageActionHash } from "../pages/page-action-executor.ts";
import { PAGE_ACTION_QUERY, pageActionServed, pageActionWriteArgs, readPageActionRow, writePageActionRow, type ConfirmPageAction } from "../pages/page-action-perspicax.ts";
import type { PageDataApprovals, PageDataAsk } from "../pages/page-data-approvals.ts";
import type { PerspicaxRoutineSession } from "../perspicax/perspicax-mcp.ts";
import type { PageCapCallContext, PageCapCallDeps } from "./page-cap-calls.ts";

export const PAGE_ACTION_ROUTE = /^\/api\/pages\/([\w-]+)\/actions\/(read|run|status)$/;

export interface PageActionTransport {
  session<T>(person: string, botId: string, work: (session: PerspicaxRoutineSession) => Promise<T>, confirm?: ConfirmPageAction): Promise<T | null>;
  confirm?(viewer: PageCapCallContext["viewer"], input: { tool: string; summary: string; fingerprint: string; args: string }): ReturnType<ConfirmPageAction>;
}

export function createPageActionHandler(deps: {
  transport: PageActionTransport;
  executor: PageActionExecutor;
  approvals: PageDataApprovals;
  connectors: NonNullable<PageCapCallDeps["connectors"]>;
  current: (ctx: PageCapCallContext) => PageCapCallContext["page"] | null;
  invalidate: (pageId: string, person: string) => void;
}) {
  return async (ctx: PageCapCallContext) => {
    const body = actionObject(await ctx.readBody(ctx.req));
    const mode = PAGE_ACTION_ROUTE.exec(ctx.path)![2];
    const actions = ctx.caps?.actions ?? [];
    const fr = ctx.lang === "fr";
    const allowed = () => {
      const page = deps.current(ctx);
      return Boolean(ctx.who.owner && actions.length > 0 && page?.status === "published" && page.currentVersion === ctx.version
        && page.linkId === ctx.page.linkId && (!page.expiresAt || page.expiresAt > Date.now())
        && actionConsentValid(page, page.versions.find((entry) => entry.n === ctx.version), actions));
    };
    if (!allowed()) return ctx.refuse(403, "not_allowed", { reason: "publication_required" });
    const principal = deps.connectors.principal(ctx.viewer);
    if (!principal) return ctx.refuse(503, "unavailable");
    const requestId = typeof body?.requestId === "string" ? body.requestId : "";
    const key = JSON.stringify([principal, ctx.page.id, requestId]);
    if (mode === "status") {
      if (!PAGE_ACTION_REQUEST_ID.test(requestId)) return ctx.refuse(400, "bad_request");
      return ctx.json(ctx.res, 200, deps.executor.status(key, requestId) ?? null);
    }
    const action = actions.find((entry) => entry.name === body?.name);
    const rowId = body?.rowId;
    if (!action) return ctx.refuse(403, "not_declared");
    if (!pageActionId(rowId) || !action.targets.includes(rowId)) return ctx.refuse(400, "bad_request");
    const field = PAGE_ACTIONS[action.name].field;
    const botId = ctx.page.botId;
    const readArgs = { resource: action.resource, id: rowId, fields: ["id", field] };
    const readCall = { tool: PAGE_ACTION_QUERY, mcpTool: `mcp__perspicax__${PAGE_ACTION_QUERY}`, summary: `ConnectWise: ${action.resource}`, input: JSON.stringify(readArgs), readOnly: true };
    const readVerdict = () => deps.connectors.verdict(ctx.viewer, readCall);
    const askFor = (source: string, label: string, by: "org" | "person" | null, binding?: Pick<PageDataAsk, "alwaysSource" | "onDecline">) => {
      const ask = { person: ctx.who.by, pageId: ctx.page.id, version: ctx.version!, source, ...binding };
      if (deps.approvals.use(ask)) return false;
      ctx.json(ctx.res, 409, {
        code: "ask_first", error: label, label, source, by: by ?? "person", version: ctx.version,
        approvalId: deps.approvals.open(ask), always: deps.approvals.alwaysOffered(),
      });
      return true;
    };
    if (mode === "read") {
      const verdict = readVerdict();
      if (verdict.rule === "deny") return ctx.refuse(403, "denied", { reason: verdict.by === "org" ? "org_rule" : "person_rule" });
      if (verdict.rule === "ask" && askFor(`action-read:${action.name}:${rowId}`, readCall.summary, verdict.by)) return;
      const row = await deps.transport.session(principal, botId, async (session) => {
        if (!allowed() || !pageActionServed(session, action, false)) return null;
        return readPageActionRow(session, action, rowId);
      }).catch(() => null);
      if (!row) return ctx.refuse(503, "unavailable", { reason: "connector_or_tool_unavailable" });
      if (!row.ok) return ctx.refuse(502, "unavailable", { reason: row.reason });
      if (Buffer.byteLength(JSON.stringify(row)) > PAGE_CAP_LIMITS.answerBytes) return ctx.refuse(413, "too_large");
      return ctx.json(ctx.res, 200, row);
    }
    const values = actionObject(body?.values);
    const expected = actionObject(body?.expected);
    const next = values?.[field];
    const original = expected?.[field];
    if (!PAGE_ACTION_REQUEST_ID.test(requestId) || typeof next !== "string" || (original !== null && typeof original !== "string")
      || Object.keys(values!).length !== 1 || Object.keys(expected!).length !== 1) return ctx.refuse(400, "bad_request");
    const input: PageActionInput = { requestId, rowId, values: { [field]: next }, expected: { [field]: original } };
    const digest = pageActionHash([ctx.page.linkId, ctx.version, action.name, input.rowId, input.values, input.expected]);
    const intent = { key, digest, requestId, row: `${action.resource}/${rowId}` };
    const existing = deps.executor.status(key, requestId, digest, true);
    if (existing) {
      if (existing.state === "unknown" && readVerdict().rule !== "deny" && readVerdict().rule !== "ask") {
        const row = await deps.transport.session(principal, botId, async (session) =>
          allowed() && pageActionServed(session, action, false) ? readPageActionRow(session, action, rowId) : null).catch(() => null);
        if (row?.ok) return ctx.json(ctx.res, 200, { ...existing, current: row.current, reason: row.current === next ? "value_matches_after_loss" : existing.reason });
      }
      return ctx.json(ctx.res, 200, existing);
    }
    if (body?.click !== true) return ctx.refuse(400, "bad_request", { reason: "click_required" });
    const summary = fr ? `ConnectWise, ${action.resource} #${rowId}, ${field} : ${JSON.stringify(original)} → ${JSON.stringify(next)}`
      : `ConnectWise, ${action.resource} #${rowId}, ${field}: ${JSON.stringify(original)} → ${JSON.stringify(next)}`;
    const label = summary.slice(0, 2_000);
    const call = { tool: action.tool, mcpTool: `mcp__perspicax__${action.tool}`, summary: label, input: JSON.stringify(pageActionWriteArgs(action, input)), readOnly: false };
    const verdict = () => deps.connectors.verdict(ctx.viewer, call);
    const journal = (decision: "auto-approved" | "user-approved" | "auto-denied", source: "user" | "custom-rule" | "custom-rule-deny" | "publication") =>
      deps.connectors.journal?.({ viewer: ctx.viewer, pageId: ctx.page.id, mcpTool: action.tool, summary: `ConnectWise: ${action.resource} ${field}`, decision, source });
    const denied = (reason: string): PageActionResult => ({ requestId, state: "refused", reason });
    const ruled = verdict();
    const approvalScope = `action:${pageActionHash([requestId, digest])}`;
    if (ruled.rule === "ask" && askFor(approvalScope, label, ruled.by, {
      alwaysSource: `action-exact:${ruled.by}:${digest}`,
      onDecline: () => deps.executor.decline(intent),
    })) {
      deps.executor.waitForApproval(intent);
      return;
    }
    const confirm: ConfirmPageAction = async () => {
      const answer = await deps.transport.confirm?.(ctx.viewer, { tool: call.mcpTool, summary: label, fingerprint: digest, args: call.input });
      const now = verdict();
      if (!allowed() || now.rule === "deny" || (now.rule === "ask" && (ruled.rule !== "ask" || now.by !== ruled.by))) return "deny";
      return answer ?? "deny";
    };
    const result = await deps.executor.run(intent, async () => {
      const send = async (session: PerspicaxRoutineSession): Promise<PageActionResult> => {
        if (!allowed()) return denied("publication_changed");
        const current = verdict();
        if (current.rule === "deny") {
          journal("auto-denied", "custom-rule-deny");
          return denied(current.by === "org" ? "org_rule" : "person_rule");
        }
        if (current.rule === "ask" && (ruled.rule !== "ask" || current.by !== ruled.by)) return denied("rule_changed");
        if (!pageActionServed(session, action, true)) return denied("connector_or_tool_unavailable");
        journal(current.rule === "ask" ? "user-approved" : "auto-approved", current.rule === "ask" ? "user" : current.rule === "allow" ? "custom-rule" : "publication");
        const changed = await writePageActionRow(session, action, input, confirm);
        if (changed.state === "accepted") deps.invalidate(ctx.page.id, ctx.who.by);
        if (changed.state === "conflict" && readVerdict().rule !== "none" && readVerdict().rule !== "allow") {
          return { requestId, state: "conflict", reason: changed.reason };
        }
        return changed;
      };
      if (ruled.rule === "deny") {
        journal("auto-denied", "custom-rule-deny");
        return denied(ruled.by === "org" ? "org_rule" : "person_rule");
      }
      return await deps.transport.session(principal, botId, send, confirm) ?? denied("connector_sign_in");
    });
    return ctx.json(ctx.res, 200, result);
  };
}
