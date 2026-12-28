import type { RoutineReadinessAnswer } from "../../shared/routine-readiness.ts";
/**
 * Public routines and routine-runs HTTP routes (#1388 wave 2 P2):
 * /api/routines*, /api/routine-runs*.
 *
 * Registered in ROUTES after the auth gate. Never imports server/index.ts.
 */
import { z } from "zod";
import type { RoutineShares } from "../routines/routine-shares.ts";
import type { IncomingMessage } from "node:http";

import type { RequestAuth } from "../auth/request-auth.ts";
import type { RunAsChooser, RunAsPerson } from "../routines/routine-run-as.ts";
import { runAsOptions } from "../routines/routine-run-as.ts";
import {
  redactRun, sharedRun,
  matchesFacts, parseRoutineScopeQuery,
  routineRunClearable,
  routineRunsSeenAnswer,
  routineScopeRefusal,
  scopedRoutineListing,
  type RoutineScopeCaller,
  type RoutineScopeDeps,
} from "../routines/routine-scope.ts";
import { routineRunsFor } from "../routines/routine-run-window.ts";
import type { Routine, RoutineRun } from "../routines/routines.ts";
import {
  routineRunInFlightRefusal,
  routineRunReceipt,
} from "./routine-run-internal.ts";
import { PASS, type RouteHandler } from "./table.ts";
import { routineAdoptionAnswer, type RoutineAdoptionDeps } from "./routine-adoption.ts";
import { outsideWrite, ROUTINE_ADOPTION_OPEN } from "../routines/routine-origin.ts";
import { routineScheduleCardZone, routineScheduleDates } from "../routines/routine-schedule-card.ts";
import { cardLocale, routineScheduleSummary } from "../routines/routine-schedule-copy.ts";
import { historyWriterOf } from "../history-writer.ts";
import { readRoutineHistory, recordRoutineChange } from "../routines/routine-history.ts";

export interface RoutinesHttpVisible {
  everything: boolean;
  bot(id: string): boolean;
  group(id: string): boolean;
}

export interface RoutinesHttpDeps {
  shares?: RoutineShares;
  listRoutines(): Routine[];
  scheduleTimeZone?(routine: Routine): string | undefined;
  check?(routine: Routine): Promise<RoutineReadinessAnswer>;
  listRuns(from?: number, to?: number): RoutineRun[];
  /** #3581: a finished run's whole report (its task's last message), when
   * the run's record keeps only its start. */
  fullReport?(run: RoutineRun): string | undefined;
  listFolders(): Record<string, string[]>;
  /** The bots that have a webhook or an app trigger, filed or not. */
  triggerBots?(): string[];
  /** #4098: each bot's stored outcomes in order. Absent on older managers. */
  listOutcomes?(): Record<string, import("../../shared/outcomes.ts").OutcomeRecord[]>;
  normalizeBody?(body: unknown, routine: { id: string; botId: string; runAs?: string }): Promise<unknown>;
  create(
    body: unknown,
    request: undefined,
    opts: Record<string, unknown>,
  ): Routine;
  wakeHold(): { hold: boolean; reason?: "running" | "due"; at?: number };
  runNow(id: string, request: undefined, startedBy: "person"): RoutineRun | null;
  runStanding(runId: string): { status: string; reason?: string; position?: number; queuedForBot?: number } | null | undefined;
  markAllSeen(allow: (run: RoutineRun) => boolean): Array<Pick<RoutineRun, "id" | "seenAt">>;
  clearRuns(allow: (run: RoutineRun) => boolean): string[];
  cancelRun(id: string): Promise<RoutineRun | null>;
  markSeen(id: string): RoutineRun | null;
  routineBotId(routineId: string): string | undefined;
  inFlightRun(routineId: string): RoutineRun | undefined;
  visible(auth: RequestAuth, path: string): RoutinesHttpVisible;
  viewerId(auth: RequestAuth): string | undefined;
  scopeCaller(auth: RequestAuth, viewerId: string | undefined): RoutineScopeCaller;
  scopeDeps(auth: RequestAuth, visible: RoutinesHttpVisible, viewerId: string | undefined): RoutineScopeDeps<object>;
  needsRun(auth: RequestAuth, botId: unknown): boolean;
  needsRunBody: { error: string; code: string };
  /** #2622: a refusal when the bot's owner does not let collaborators
   * create routines and this caller is not its owner or manager. */
  createRefused?(auth: RequestAuth, botId: unknown): { error: string; code: string } | null;
  hiddenTarget(body: unknown, visible: RoutinesHttpVisible): string | null;
  resultsRefusal(auth: RequestAuth, body: unknown): string | null;
  runAsChoice(
    auth: RequestAuth,
    body: unknown,
  ): { runAs?: string } | { refusal: { status: number; error: string; code: string; permission?: string } };
  actorKey(auth: RequestAuth & { kind: "session" }): string;
  nobodyKey(): string;
  withWriter<T>(writer: string, work: () => T): T;
  routineActor(auth: RequestAuth): { actorPrincipalId: string; through?: string } | undefined;
  /** What a person's AI client is told of a routine it just made that runs without the saved secrets (server/routines/routine-origin.ts). */
  withheldNotice?(auth: RequestAuth, routineId: string): string | undefined;
  /** Adopting a routine (server/routes/routine-adoption.ts). */
  adoption?: Pick<RoutineAdoptionDeps<Routine>, "open" | "view" | "adopt">;
  isTriggerSchedule(schedule: unknown): boolean;
  bindOwnedTrigger(routine: Routine): void;
  auditRunAs(auth: RequestAuth, routine: Routine, before: string | undefined): void;
  onWire(routine: Routine): object;
  /** #7933 review: where a routine will run, resolved on the server (its own
   * rule, not the viewer's), for the routine's pages. No device name. */
  runPlace?(routine: Routine): NonNullable<import("../../shared/routines.ts").Routine["runPlace"]> | null;
  mayRunNow(auth: RequestAuth, routine: Routine): boolean;
  receiptFacts(routine: Pick<Routine, "botId" | "name">, run: RoutineRun): { botName: string; reportsTo: string };
  auditRunNow(auth: RequestAuth, routine: Routine, run: RoutineRun): void;
  routineVisible(routine: { botId?: unknown; groupId?: unknown }, visible: RoutinesHttpVisible): boolean;
  routineSeenBy(
    routine: { botId?: unknown; groupId?: unknown; runAs?: unknown; sourceThreadId?: unknown },
    viewerId: string,
  ): boolean;
  runAsChooser(auth: RequestAuth): RunAsChooser | null;
  runAsPeople(): RunAsPerson[];
  bot(id: string): { id: string; ownerUserId?: unknown } | null | undefined;
  botOwner(bot: { ownerUserId?: unknown }): string;
  principalMayRun(
    principalId: string,
    run: { botId: string; target?: string; groupId?: string },
  ): boolean;
  consentActive(principalId: string): boolean;
  principalName(principalId: string): { name?: string; login?: string } | null;
  patchAs(auth: RequestAuth, req: IncomingMessage, id: string, body: unknown): { status: number; body: unknown } | Promise<{ status: number; body: unknown }>;
  deleteAs(auth: RequestAuth, id: string): { status: number; body: unknown };
  mayCancel(auth: RequestAuth, run: RoutineRun, routine: Routine | undefined): boolean;
  auditCleared(auth: RequestAuth, count: number): void;
  effectiveRunAs(routine: { runAs?: string; botId: string }): string | undefined;
}

export function createRoutinesHttpRoutes(deps: RoutinesHttpDeps): RouteHandler {
  return async ({ req, res, url, path, method, auth, json, readBody }) => {
    if (
      !path.startsWith("/api/routines")
      && !path.startsWith("/api/routine-runs")
    ) {
      return PASS;
    }
    // /api/routines/bulk, /folders and /outcomes live in their own modules.
    if (path === "/api/routines/bulk" || path.startsWith("/api/routines/folders") || path.startsWith("/api/routines/outcomes")) {
      return PASS;
    }

    const actor = auth.kind === "session" ? auth.session.principalId?.trim().toLowerCase() : undefined;
    const ownerOf = (routine: Routine) => {
      const bot = deps.bot(routine.botId);
      return bot ? deps.botOwner(bot) : undefined;
    };
    const invited = (routine: Routine) => {
      if (!actor || !deps.shares) return false;
      const owner = ownerOf(routine);
      return Boolean(owner && deps.shares.list(routine.id, owner).includes(actor));
    };
    if (path === "/api/routines" && method === "GET") {
      const query = parseRoutineScopeQuery(url.searchParams);
      if ("error" in query) return json(res, 400, query);
      const viewerId = deps.viewerId(auth);
      const visible = deps.visible(auth, path);
      const caller = deps.scopeCaller(auth, viewerId);
      const refusal = routineScopeRefusal(caller, query.scope);
      if (refusal) return json(res, 403, refusal);
      // listRuns deps may return raw journal rows (listRunsRaw): this handler
      // JSON.stringifies and drops them, so a full cloneRun pass is wasted CPU
      // on cold start when the client hydrates /api/routines with no window.
      // `since` loads the app's window; `from`/`to` a range; `thread` one conversation's runs.
      const runs = routineRunsFor((from, to) => deps.listRuns(from, to), url.searchParams);
      // #7933 review: the place each listed routine will run, resolved on
      // the server, so the pages read it without the bot's device names.
      const placeOf = (listed: Routine) => {
        try { return deps.runPlace?.(listed) ?? null; } catch { return null; }
      };
      const scope = deps.scopeDeps(auth, visible, viewerId);
      const listing = scopedRoutineListing(
        query,
        caller,
        deps.listRoutines(),
        runs,
        {
          ...scope,
          invited,
          // #3581: only the run window requests the full report alongside the clipped output.
          fullReport: url.searchParams.get("run") ? deps.fullReport : undefined,
          wire: (listed) => ({ ...deps.onWire(listed), ...(() => { const place = placeOf(listed); return place ? { runPlace: place } : {}; })() }),
        },
      );
      const listedBots = new Set(listing.routines.map((row) => row.bot.id));
      const shownBot = (botId: string) => (visible.everything || visible.bot(botId)) && (listedBots.has(botId) || !deps.needsRun(auth, botId));
      const folders = Object.fromEntries(Object.entries(deps.listFolders()).filter(([botId]) => shownBot(botId)));
      const outcomes = Object.fromEntries(Object.entries(deps.listOutcomes?.() ?? {}).filter(([botId]) => shownBot(botId)));
      // Triggers come from the viewer's own feed. Match the bot itself, independently of any routine's runAs.
      const triggerBotIds = [...new Set([...Object.keys(folders), ...(deps.triggerBots?.() ?? []).filter(shownBot)])].filter(botId => matchesFacts(query, botId, scope.facts({ botId })));
      return json(res, 200, { ...listing, folders, triggerBotIds, ...(Object.keys(outcomes).length ? { outcomes } : {}) });
    }

    if (path === "/api/routines" && method === "POST") {
      let body = await readBody(req);
      const visible = deps.visible(auth, path);
      const hidden = deps.hiddenTarget(body, visible);
      if (hidden) return json(res, 404, { error: hidden });
      if (deps.needsRun(auth, (body as { botId?: unknown } | null)?.botId)) {
        return json(res, 403, deps.needsRunBody);
      }
      const refused = deps.createRefused?.(auth, (body as { botId?: unknown } | null)?.botId);
      if (refused) return json(res, 403, refused);
      const notYours = deps.resultsRefusal(auth, body);
      if (notYours) return json(res, 403, { error: notYours });
      const runAsChoice = deps.runAsChoice(auth, body);
      if ("refusal" in runAsChoice) {
        return json(res, runAsChoice.refusal.status, {
          error: runAsChoice.refusal.error,
          code: runAsChoice.refusal.code,
          ...(runAsChoice.refusal.permission ? { permission: runAsChoice.refusal.permission } : {}),
        });
      }
      if (deps.normalizeBody && (body as { precheck?: { source?: { type?: string } } })?.precheck?.source?.type === "tool") {
        try {
          body = await deps.normalizeBody(body, { id: "", botId: (body as { botId: string }).botId, runAs: runAsChoice.runAs ?? deps.routineActor(auth)?.actorPrincipalId });
        } catch (error) {
          return json(res, 400, { error: error instanceof Error ? error.message : String(error) });
        }
      }
      const writer = auth.kind === "session" ? deps.actorKey(auth) : deps.nobodyKey();
      const routine = deps.withWriter(writer, () =>
        deps.create(body, undefined, { ...deps.routineActor(auth), ...outsideWrite(deps.routineActor(auth)), ...runAsChoice }));
      const notice = deps.withheldNotice?.(auth, routine.id);
      if (deps.isTriggerSchedule(routine.schedule)) deps.bindOwnedTrigger(routine);
      deps.auditRunAs(auth, routine, deps.routineActor(auth)?.actorPrincipalId);
      recordRoutineChange(routine.botId, routine.id, "create", body, historyWriterOf(auth));
      return json(res, 201, { routine: deps.onWire(routine), ...(notice ? { notice } : {}) });
    }

    if (path === "/api/routines/wake" && method === "GET") {
      return json(res, 200, deps.wakeHold());
    }

    let routineMatch = path.match(/^\/api\/routines\/([\w-]+)\/run$/);
    if (routineMatch && method === "POST") {
      const target = deps.listRoutines().find((candidate) => candidate.id === routineMatch![1]);
      const shared = target && invited(target);
      if (!shared && deps.needsRun(auth, deps.routineBotId(routineMatch[1]!))) {
        return json(res, 403, deps.needsRunBody);
      }
      if (target && !shared && !deps.mayRunNow(auth, target)) {
        return json(res, 403, {
          error: "Only the bot's owner, the person this routine runs as or an admin can run it now.",
          code: "run_now_not_allowed",
          permission: "routines.runNowAny",
        });
      }
      const body = await readBody(req) as { action?: unknown; check?: unknown } | null;
      if (body?.action === "check" || body?.check === true) {
        if (shared && (deps.needsRun(auth, target.botId) || !deps.mayRunNow(auth, target))) return json(res, 403, deps.needsRunBody);
        if (!target) return json(res, 404, { error: "no such routine" });
        if (!deps.check) return json(res, 503, { error: "Routine checks are unavailable" });
        return json(res, 200, await deps.check(target));
      }
      const current = target ? deps.inFlightRun(target.id) : undefined;
      if (target && current) {
        const standing = deps.runStanding(current.id);
        return json(res, 409, routineRunInFlightRefusal({
          routineName: target.name || current.routineName,
          runId: current.id,
          ...deps.receiptFacts(target, current),
          standing: standing ?? undefined,
        }));
      }
      const run = deps.runNow(routineMatch[1]!, undefined, "person");
      if (run && target) deps.auditRunNow(auth, target, run);
      if (!run) return json(res, 404, { error: "no such routine" });
      const standing = deps.runStanding(run.id);
      const message = routineRunReceipt({
        routineName: target?.name || run.routineName,
        runId: run.id,
        ...(target ? deps.receiptFacts(target, run) : {}),
        standing: standing ?? undefined,
      });
      return json(res, 201, { run: shared ? sharedRun(run) : run, standing, message });
    }

    if (path === "/api/routines/run-as-options" && method === "GET") {
      res.setHeader("cache-control", "no-store");
      const visible = deps.visible(auth, path);
      const viewerId = deps.viewerId(auth);
      const routineId = url.searchParams.get("routineId") ?? "";
      const existing = routineId ? deps.listRoutines().find((row) => row.id === routineId) : undefined;
      if (
        routineId
        && (!existing || !deps.routineVisible(existing, visible) || (viewerId && !deps.routineSeenBy(existing, viewerId)))
      ) {
        return json(res, 404, { error: "no such routine" });
      }
      const botId = url.searchParams.get("botId") || existing?.botId || "";
      if (deps.hiddenTarget({ botId }, visible)) return json(res, 404, { error: "no such bot" });
      const bot = deps.bot(botId);
      const chooser = deps.runAsChooser(auth);
      if (!bot || !chooser) return json(res, 200, { canChoose: false, people: [] });
      const target = url.searchParams.get("target") || existing?.target;
      const groupId = url.searchParams.get("groupId") || existing?.groupId;
      const options = runAsOptions({
        chooser,
        people: deps.runAsPeople(),
        botOwnerId: deps.botOwner(bot) || undefined,
        mayRun: (principalId) => deps.principalMayRun(principalId, {
          botId,
          ...(target ? { target } : {}),
          ...(groupId ? { groupId } : {}),
        }),
        delegated: (principalId) => deps.consentActive(principalId),
      });
      const currentId = existing ? deps.effectiveRunAs(existing) : chooser.principalId;
      const currentPerson = currentId ? deps.principalName(currentId) : null;
      return json(res, 200, {
        ...options,
        ...(currentId ? {
          current: {
            principalId: currentId,
            name: currentPerson?.name || currentPerson?.login || "",
            ...(deps.consentActive(currentId) ? {} : { pending: true }),
          },
        } : {}),
      });
    }

    // Sharing changes only this routine. Never send a mixed patch to the scheduler.
    const sharing = path.match(/^\/api\/routines\/([\w-]+)$/);
    const patch = sharing && method === "PATCH" ? await readBody(req) : undefined;
    if (sharing && ((method === "GET" && url.searchParams.has("sharing")) || (patch && typeof patch === "object" && "share" in patch))) {
      const routine = deps.listRoutines().find(row => row.id === sharing[1]);
      if (!actor || !routine || !deps.shares || ownerOf(routine) !== actor) return json(res, 403, deps.needsRunBody);
      const people = deps.runAsPeople().filter(p => !p.disabled && !p.service && p.principalId !== actor);
      if (method === "PATCH") {
        const parsed = z.object({ share: z.object({ principalId: z.string(), grant: z.boolean() }).strict() }).strict().safeParse(patch);
        if (!parsed.success) return json(res, 400, { error: "Invalid invitation" });
        const { principalId, grant } = parsed.data.share;
        if (grant && !people.some(p => p.principalId === principalId)) return json(res, 404, { error: "No such colleague" });
        deps.shares.change(routine.id, actor, principalId, grant);
      }
      res.setHeader("cache-control", "no-store");
      return json(res, 200, { people: people.map(({ principalId, name, avatarUrl }) => ({ principalId, name, avatarUrl })), invited: deps.shares.list(routine.id, actor) });
    }

    const adoptionMatch = path.match(/^\/api\/routines\/([\w-]+)\/adoption$/);
    if (adoptionMatch && (method === "GET" || method === "POST")) {
      const visible = deps.visible(auth, path);
      const viewerId = deps.viewerId(auth);
      const answer = routineAdoptionAnswer<Routine>({
        open: () => Boolean(deps.adoption && (deps.adoption.open ? deps.adoption.open() : ROUTINE_ADOPTION_OPEN)),
        routine: (id) => {
          const target = deps.listRoutines().find((candidate) => candidate.id === id);
          return target && deps.routineVisible(target, visible) && (!viewerId || deps.routineSeenBy(target, viewerId)) ? target : undefined;
        },
        botOwner: (botId) => { const bot = deps.bot(botId); return bot ? deps.botOwner(bot) : undefined; },
        routineActor: deps.routineActor,
        onWire: deps.onWire,
        view: (id, owner) => deps.adoption?.view(id, owner) ?? null,
        adopt: (id, owner, seen) => deps.adoption?.adopt(id, owner, seen) ?? null,
      }, auth, method, adoptionMatch[1]!, method === "POST" ? await readBody(req) : undefined);
      res.setHeader("cache-control", "no-store");
      if (answer.status < 300 && method === "POST") recordRoutineChange(deps.routineBotId(adoptionMatch[1]!) ?? "", adoptionMatch[1]!, "update", { adopted: true }, historyWriterOf(auth));
      return json(res, answer.status, answer.body);
    }

    const checkMatch = path.match(/^\/api\/routines\/([\w-]+)\/check$/);
    const detailMatch = path.match(/^\/api\/routines\/([\w-]+)$/);
    if ((checkMatch && method === "POST") || (detailMatch && method === "GET")) {
      const id = (checkMatch ?? detailMatch)![1]!;
      const target = deps.listRoutines().find(candidate => candidate.id === id);
      const visible = deps.visible(auth, path);
      const viewerId = deps.viewerId(auth);
      if (!target || !deps.routineVisible(target, visible) || (viewerId && !deps.routineSeenBy(target, viewerId))) return json(res, 404, { error: "no such routine" });
      if (checkMatch) {
        if (deps.needsRun(auth, target.botId)) return json(res, 403, deps.needsRunBody);
        if (!deps.mayRunNow(auth, target)) return json(res, 403, { error: "Only the bot's owner, the person this routine runs as or an admin can check it.", code: "run_now_not_allowed", permission: "routines.runNowAny" });
        if (!deps.check) return json(res, 503, { error: "Routine checks are unavailable" });
        res.setHeader("cache-control", "no-store");
        return json(res, 200, await deps.check(target));
      }
      if (url.searchParams.has("schedule")) {
        res.setHeader("cache-control", "no-store");
        const scope = deps.scopeDeps(auth, visible, viewerId);
        const language = cardLocale(url.searchParams.get("lang"));
        const timeZone = routineScheduleCardZone(target, deps.scheduleTimeZone?.(target));
        return json(res, 200, {
          routine: { ...deps.onWire(target), canEdit: scope.canEdit(target), canRun: scope.canRun(target) },
          summary: routineScheduleSummary(target, timeZone, language),
          dates: routineScheduleDates(target, Date.now(), timeZone),
          timeZone,
        });
      }
      const latest = deps.listRuns().filter(run => run.routineId === target.id).sort((a, b) => b.createdAt - a.createdAt)[0];
      const scope = deps.scopeDeps(auth, visible, viewerId);
      const lastRun = latest && (scope.mine(latest) ? latest : redactRun(latest));
      // #7933 review: the place the routine's pages read, resolved on the server.
      let place: NonNullable<RoutinesHttpDeps["runPlace"]> extends (...args: never) => infer P ? P : never = null;
      try { place = deps.runPlace?.(target) ?? null; } catch { place = null; }
      // #4940: its changes, newest first, each with who wrote it
      return json(res, 200, { routine: { ...deps.onWire(target), ...(place ? { runPlace: place } : {}) }, lastRun, readiness: lastRun?.readiness, history: readRoutineHistory(target.botId, target.id) });
    }

    routineMatch = path.match(/^\/api\/routines\/([\w-]+)$/);
    if (routineMatch && method === "PATCH") {
      const body = patch;
      const done = await deps.patchAs(auth, req, routineMatch[1]!, body);
      // #4940: who changed what, for the routine's history
      const botId = deps.routineBotId(routineMatch[1]!);
      if (done.status < 300 && botId) recordRoutineChange(botId, routineMatch[1]!, "update", body, historyWriterOf(auth));
      return json(res, done.status, done.body);
    }
    if (routineMatch && method === "DELETE") {
      const botId = deps.routineBotId(routineMatch[1]!);
      const done = deps.deleteAs(auth, routineMatch[1]!);
      if (done.status < 300 && botId) recordRoutineChange(botId, routineMatch[1]!, "delete", undefined, historyWriterOf(auth));
      return json(res, done.status, done.body);
    }

    if (path === "/api/routine-runs/seen-all" && method === "POST") {
      const viewerId = deps.viewerId(auth);
      const visible = deps.visible(auth, path);
      const scope = deps.scopeDeps(auth, visible, viewerId);
      const stamped = deps.markAllSeen((run) => scope.mine(run));
      return json(res, 200, routineRunsSeenAnswer(stamped));
    }

    if (path === "/api/routine-runs" && method === "DELETE") {
      const query = parseRoutineScopeQuery(url.searchParams);
      if ("error" in query) return json(res, 400, query);
      const viewerId = deps.viewerId(auth);
      const visible = deps.visible(auth, path);
      const caller = deps.scopeCaller(auth, viewerId);
      const refusal = routineScopeRefusal(caller, query.scope);
      if (refusal) return json(res, 403, refusal);
      const scope = deps.scopeDeps(auth, visible, viewerId);
      const removed = deps.clearRuns(routineRunClearable(query, caller, deps.listRoutines(), scope));
      if (removed.length) deps.auditCleared(auth, removed.length);
      return json(res, 200, { ok: true, removed });
    }

    const runMatch = path.match(/^\/api\/routine-runs\/([\w-]+)\/(cancel|seen)$/);
    if (runMatch && method === "POST") {
      if (runMatch[2] === "cancel") {
        const existing = deps.listRuns().find((candidate) => candidate.id === runMatch[1]);
        if (existing) {
          if (deps.needsRun(auth, existing.botId)) return json(res, 403, deps.needsRunBody);
          const target = deps.listRoutines().find((candidate) => candidate.id === existing.routineId);
          if (!deps.mayCancel(auth, existing, target)) {
            return json(res, 403, {
              error: "Only the bot's owner, the person this routine runs as or an admin can stop this run.",
              code: "run_now_not_allowed",
              permission: "routines.runNowAny",
            });
          }
        }
      }
      if (runMatch[2] === "seen") {
        const viewerId = deps.viewerId(auth);
        const visible = deps.visible(auth, path);
        const target = deps.listRuns().find((candidate) => candidate.id === runMatch[1]);
        if (!target || !deps.scopeDeps(auth, visible, viewerId).mine(target)) {
          return json(res, 404, { error: "no such run" });
        }
      }
      const run = runMatch[2] === "cancel"
        ? await deps.cancelRun(runMatch[1]!)
        : deps.markSeen(runMatch[1]!);
      return run ? json(res, 200, { run }) : json(res, 404, { error: "no such active run" });
    }

    return PASS;
  };
}
