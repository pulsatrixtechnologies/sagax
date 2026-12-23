// The engines' usage limits and the automations that wait for them to reset.
// Client scope (request-auth CLIENT_ALLOW): the person's own sandbox.
//   GET  /api/limit-resets              each engine's limit: how full, when it resets, whether it refuses work
//   POST /api/limit-resets/continue     {botId, threadId}: the stopped turn's "Continue when your limit resets";
//                                       while the conversation's message is held for the reset, no second run ({held})
//   POST /api/limit-resets/after-reset  {routineId, engine}: move only that automation's next run past the reset
//   POST /api/limit-resets/release      {engine}: "Try again now", end the engine's limit hold at once (upstream #5199)
import { AFTER_RESET_MS, type LimitResetSchedule } from "../../shared/limit-reset.ts";
import { LIMIT_RECHECK_MS } from "../usage/limit-resets.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { LimitResetView } from "../usage/limit-reset-host.ts";
import type { RoutineRequestService } from "../routines/routine-requests.ts";
import type { Routine, RoutineManager } from "../routines/routines.ts";
import { PASS, type RouteHandler } from "./table.ts";
import { listedRoutine } from "../routines/routine-lookup.ts";

export interface LimitResetRouteDeps {
  /** The asking person's limits (#1918): each engine from the account that pays their turns on it, their own
   * subscription or key, or the server's only when their turns run on it. Solo: the server's accounts. */
  limits: (auth: RequestAuth) => LimitResetView;
  routines: RoutineManager;
  requests: Pick<RoutineRequestService, "submit">;
  /** The conversation's title, or null when the bot has no such conversation this person reads. */
  threadTitle(botId: string, threadId: string, auth: RequestAuth): string | null;
  /** The person who asks, on a server several people share: the continuation runs as them. */
  person(auth: RequestAuth, botId: string, threadId: string): string | undefined;
  /** The engine this conversation runs on now. */
  threadEngine(botId: string, threadId: string): string | undefined;
  engineName(engine: string): string;
  /** #3552: when the message the server holds in this conversation goes
   * again at the reset, or null when none is held. */
  heldUntil?(botId: string, threadId: string): number | null;
  /** The automation the button made, for whoever's it is (a Cloud home's authors). */
  created?(routineId: string, auth: RequestAuth): void;
}

const MAX_TITLE = 60;

/** What the continuation is told: the previous turn stopped on the limit, so it picks up from there without redoing work. */
export function continueInstructions(title: string, engine: string): string {
  return `Continue the conversation “${title}” where it stopped. Your previous turn here was cut off because ${engine}'s usage limit ` +
    "was reached before you finished. Read the conversation, pick up exactly where you left off and finish the work; do not redo " +
    "what is already done. Then say in a sentence or two what you finished.";
}

/** The conversation's "Continue at" automation (one at most), if any. */
export function continueAutomationIn(routines: readonly Routine[], botId: string, threadId: string): Routine | undefined {
  return routines.find((routine) => routine.enabled && routine.botId === botId && routine.sourceThreadId === threadId &&
    routine.schedule.type === "limit_reset" && routine.schedule.repeat === "once");
}

const text = (value: unknown, max: number) => typeof value === "string" && value.trim() && value.length <= max ? value.trim() : null;

export function createLimitResetRoutes(deps: LimitResetRouteDeps): RouteHandler {
  return async ({ req, res, url, path, method, auth, json, readBody }) => {
    if (path === "/api/limit-resets" && method === "GET") {
      res.setHeader("cache-control", "no-store");
      const limits = deps.limits(auth);
      // Check again reads usage unless it was read moments ago. A background look keeps the five-minute read.
      const refresh = url.searchParams.get("refresh") === "1";
      const fresh = limits.ensureFresh(refresh ? LIMIT_RECHECK_MS : undefined);
      if (refresh || limits.report().checkedAt === 0) await fresh;
      return json(res, 200, limits.report());
    }
    if (path === "/api/limit-resets/continue" && method === "POST") {
      const body = await readBody(req, 4096) as Record<string, unknown> | null;
      const botId = text(body?.botId, 128), threadId = text(body?.threadId, 128);
      if (!botId || !threadId) return json(res, 400, { error: "botId and threadId are required" });
      const title = deps.threadTitle(botId, threadId, auth);
      if (title === null) return json(res, 404, { error: "no such conversation" });
      const existing = continueAutomationIn(deps.routines.listRoutines(), botId, threadId);
      // #3552: one way to resume. The server already sends the held message
      // again at the reset: answer that plan, never a second run, and an
      // automation made before the message was held goes.
      const held = deps.heldUntil?.(botId, threadId) ?? null;
      if (held !== null) {
        if (existing) deps.routines.remove(existing.id);
        return json(res, 200, { held: { at: held } });
      }
      if (existing) return json(res, 200, { routine: existing });
      const engine = deps.threadEngine(botId, threadId);
      if (!engine) return json(res, 409, { error: "This conversation has no engine to wait for." });
      const short = title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1).trimEnd()}…` : title;
      const schedule: Omit<LimitResetSchedule, "at"> = { type: "limit_reset", engine, repeat: "once" };
      try {
        const submitted = await deps.requests.submit({ botId, threadId, actorPrincipalId: deps.person(auth, botId, threadId), proposal: { action: "create", routine: {
          name: `Continue “${short}”`.slice(0, 80), instructions: continueInstructions(short, deps.engineName(engine)), schedule,
        } } });
        const routineId = submitted.result?.resultId;
        const routine = routineId ? listedRoutine(deps.routines, routineId) : undefined;
        if (routine) deps.created?.(routine.id, auth);
        return json(res, 201, { routine, messageId: submitted.messageId });
      } catch (error) {
        const status = (error as { status?: unknown }).status;
        return json(res, typeof status === "number" ? status : 400, { error: error instanceof Error ? error.message : String(error) });
      }
    }
    if (path === "/api/limit-resets/release" && method === "POST") {
      const body = await readBody(req, 4096) as Record<string, unknown> | null;
      const engine = text(body?.engine, 128);
      if (!engine) return json(res, 400, { error: "engine is required" });
      const limits = deps.limits(auth);
      limits.release(engine);
      return json(res, 200, limits.report());
    }
    if (path === "/api/limit-resets/after-reset" && method === "POST") {
      const body = await readBody(req, 4096) as Record<string, unknown> | null;
      const routineId = text(body?.routineId, 200), engine = text(body?.engine, 128);
      if (!routineId || !engine) return json(res, 400, { error: "routineId and engine are required" });
      const reset = deps.limits(auth).resetAt(engine);
      if (reset === null) return json(res, 409, { error: "That limit's reset time is not known yet." });
      const routine = deps.routines.deferNextRun(routineId, Math.max(reset + AFTER_RESET_MS, Date.now()));
      return routine ? json(res, 200, { routine }) : json(res, 404, { error: "no such automation" });
    }
    return PASS;
  };
}
