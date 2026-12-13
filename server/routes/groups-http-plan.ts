// GET and POST /api/groups/:id/plan. A read-only room can read the plan and cannot save one.
import type { IncomingMessage } from "node:http";
import { channelViewerId } from "../rooms/channel-visibility.ts";
import {
  fileRoomPlanStore,
  memoryRoomPlanStore,
  saveRoomPlan,
  type RoomPlanStore,
} from "../rooms/room-plan-versions.ts";
import type { GroupsHttpDeps, GroupsHttpScratch } from "./groups-http-types.ts";
import { PASS, type RouteContext } from "./table.ts";

const fallbackPlans = memoryRoomPlanStore();

type PlanGroup = { id: string; humanIds?: string[]; section?: unknown; peopleDm?: boolean };

type PlanDeps = {
  store: { group(id: string): PlanGroup | null | undefined };
  isPerspicax: boolean;
  groupPostAllowed: GroupsHttpDeps["groupPostAllowed"];
  dataDir?: string;
};

function plansFor(deps: PlanDeps): RoomPlanStore {
  return deps.dataDir ? fileRoomPlanStore(deps.dataDir) : fallbackPlans;
}

export async function getOrPostGroupPlan(deps: PlanDeps, ctx: RouteContext, scratch: GroupsHttpScratch): Promise<typeof PASS | void> {
  const match = ctx.path.match(/^\/api\/groups\/([\w-]+)\/plan$/);
  const { method } = ctx;
  if (!match) return PASS;
  if (method !== "GET" && method !== "POST") return PASS;
  const groupId = match[1]!;
  const group = deps.store.group(groupId);
  if (!group || !scratch.visible.group(groupId)) {
    ctx.json(ctx.res, 404, { error: "no such group" });
    return;
  }
  const canEdit = !deps.isPerspicax || deps.groupPostAllowed(group, channelViewerId(ctx.auth));
  const plans = plansFor(deps);
  if (method === "GET") {
    const offset = Number(ctx.url.searchParams.get("offset") ?? "0");
    if (!Number.isInteger(offset) || offset < 0) {
      ctx.json(ctx.res, 400, { error: "offset must be a nonnegative integer" });
      return;
    }
    const page = plans.page(groupId, { offset });
    ctx.json(ctx.res, 200, {
      canEdit,
      current: plans.latest(groupId),
      versions: page.versions,
      total: page.total,
      offset: page.offset,
      ...(page.nextOffset !== undefined ? { nextOffset: page.nextOffset } : {}),
    });
    return;
  }
  if (!canEdit) {
    ctx.json(ctx.res, 403, { error: "you may read this channel, not post in it", code: "read_only" });
    return;
  }
  const body = await ctx.readBody(ctx.req as IncomingMessage);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    ctx.json(ctx.res, 400, { error: "body must be a JSON object" });
    return;
  }
  const record = body as { text?: unknown; handoff?: unknown; baseRevision?: unknown };
  const text = typeof record.text === "string" ? record.text : "";
  const handoff = typeof record.handoff === "string" ? record.handoff : "";
  const head = plans.latest(groupId)?.revision ?? 0;
  const baseRevision = typeof record.baseRevision === "number" && Number.isInteger(record.baseRevision) ? record.baseRevision : head;
  const saved = saveRoomPlan(plans, groupId, { text, handoff, baseRevision });
  if (!saved.ok && saved.code === "empty") {
    ctx.json(ctx.res, 422, { error: "text required", code: "empty" });
    return;
  }
  if (!saved.ok && saved.code === "conflict") {
    ctx.json(ctx.res, 409, {
      error: "plan changed",
      code: "conflict",
      current: saved.versions.at(-1) ?? null,
      versions: saved.versions,
      total: saved.total,
      offset: saved.offset,
      ...(saved.nextOffset !== undefined ? { nextOffset: saved.nextOffset } : {}),
    });
    return;
  }
  if (!saved.ok) {
    ctx.json(ctx.res, 422, { error: "plan is too long", code: "too_long" });
    return;
  }
  ctx.json(ctx.res, 200, {
    current: saved.version,
    versions: saved.versions,
    total: saved.total,
    offset: saved.offset,
    ...(saved.nextOffset !== undefined ? { nextOffset: saved.nextOffset } : {}),
  });
}
