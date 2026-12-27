// A person's own approval rules (2026-10-14,
// docs/superpowers/specs/2026-10-14-bot-owner-permissions.md). 2026-10-26:
// a bot's permission mode is no longer a setting of its own (GET/PUT
// /api/bots/:id/permission-mode is gone): the bot's one approval level
// decides what no rule covers (owner-autonomy.ts ownerModeForLevel).
//
//   GET    /api/approval-rules?botId=        -> { rules }: the caller's rules
//                                               (and their bots' earlier
//                                               per-bot Allow keys, `legacy`)
//   PATCH  /api/approval-rules/:id           { behavior?, description?, botId?, anyTarget?, outside? }
//                                            (`outside`: it also answers requests that come by email or by text)
//   DELETE /api/approval-rules/:id           (also an Always allow someone
//                                               else saved on an admin's card
//                                               of a bot the caller owns or
//                                               administers, 2026-10-21)
//
// Every route is the caller's own: their rules, their bots. A local
// service or a turn's token is never a person here (`manager` is null), so
// a bot cannot widen its own leash.
import { z } from "zod";
import { PERSON_APPROVAL_MODES, type PersonApprovalMode } from "../../shared/approval-mode.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { isRuleBehavior, type OwnerRule } from "../approvals/owner-approval.ts";
import { confirmedOwnerRule, manualRuleCandidate, recognizeOwnerRule } from "../approvals/manual-owner-rule.ts";
import type { OwnerApprovalStore } from "../approvals/owner-approval-store.ts";
import { ORG_ALWAYS_ALLOW_OFF, standingGrantsAllowed } from "../rules/custom-rules-org.ts";
import { PASS, type RouteHandler } from "./table.ts";

export interface LegacyRule extends OwnerRule {
  legacy: true;
}

export interface OwnerApprovalRouteDeps {
  store: OwnerApprovalStore;
  /** The person on this request, or null (a local service, nobody). */
  manager: (auth: RequestAuth) => string | null;
  /** The bots this person owns now, with their earlier per-bot Allow keys. */
  ownedBots: (personId: string) => ReadonlyArray<{ id: string; name: string; threadId: string; alwaysAllow?: readonly string[] }>;
  /** A bot's current owner, or null when there is no such bot. */
  ownerOf: (botId: string) => string | null;
  /** A bot's name for the list (a rule saved on a bot someone else owns,
   * an admin's rule on a member's bot), or undefined when it is gone. */
  botName?: (botId: string) => string | undefined;
  /** 2026-10-21 the rules saved on an admin's card of this bot
   * (`from: "admin"`) by someone else, that this person may see and remove:
   * the bot's owner and an organization admin. Empty for anyone else. */
  sharedBotRules?: (personId: string, botId: string) => OwnerRule[];
  /** Whether this person manages this bot's rules without owning it (an
   * organization admin). */
  managesBot?: (personId: string, botId: string) => boolean;
  /** The name of the person who saved a rule, never an id. */
  personName?: (personId: string) => string | undefined;
  /** An earlier per-bot Allow key in plain words. */
  describeLegacy: (key: string, personId?: string) => string;
  /** Remove an earlier Allow key from a bot and its conversations. */
  revokeLegacy: (botId: string, key: string) => void;
  audit: (row: { action: string; botId?: string; personId: string; before?: Record<string, unknown>; after?: Record<string, unknown> }, auth: RequestAuth) => void;
  /** 2026-10-16 (security keys): a change that loosens (a rule that allows,
   * a looser mode) needs the person's key when they chose "rule-change"
   * (shared/step-up.ts). Null lets it through; else the refusal. */
  stepUp?: (auth: RequestAuth, personId: string, action: "approval-rules.allow" | "rules.remove" | "approval-mode", detail: Record<string, unknown>, stepUp: unknown) => { status: number; body: unknown } | null;
  /** Reconcile active turns around a durable change. */
  changeDefaultMode?: (personId: string, mode: PersonApprovalMode | null) => Promise<void>;
  blockingRuleChanged?: (rule: OwnerRule) => Promise<void>;
  followDefault?: (auth: RequestAuth, personId: string, botId: string, stepUp: unknown) => Promise<{ status: number; body: unknown }>;

}

export function legacyRuleId(botId: string, key: string): string {
  return `legacy_${Buffer.from(`${botId}\n${key}`).toString("base64url")}`;
}

export function parseLegacyRuleId(id: string): { botId: string; key: string } | null {
  if (!id.startsWith("legacy_")) return null;
  const [botId, ...rest] = Buffer.from(id.slice(7), "base64url").toString("utf8").split("\n");
  const key = rest.join("\n");
  return botId && key ? { botId, key } : null;
}

const previewSchema = z.strictObject({ sentence: z.string().trim().min(1).max(500) });
const defaultModeSchema = z.strictObject({ mode: z.enum(PERSON_APPROVAL_MODES).nullable(), stepUp: z.unknown().optional() });

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function createOwnerApprovalRoutes(deps: OwnerApprovalRouteDeps): RouteHandler {
  const legacyRules = (personId: string, botId?: string): LegacyRule[] => deps.ownedBots(personId)
    .filter((bot) => botId === undefined || bot.id === botId)
    .flatMap((bot) => (bot.alwaysAllow ?? []).map((key) => ({
      id: legacyRuleId(bot.id, key),
      legacy: true as const,
      ownerId: personId,
      botId: bot.id,
      tool: key.startsWith("mcp:") ? key.slice(4) : key,
      scope: {},
      behavior: "allow" as const,
      description: deps.describeLegacy(key, personId),
      createdAt: 0,
      updatedAt: 0,
    })));

  return async ({ req, res, url, path, method, auth, json, readBody }) => {
    if (path === "/api/approval-rules" && method !== "GET" && method !== "POST") return json(res, 405, { error: "GET or POST only" });
    if (path === "/api/approval-rules" && method === "POST") {
      const me = deps.manager(auth);
      if (!me) return json(res, 403, { error: "Sign in to change your approval rules." });
      const parsed = confirmedOwnerRule.safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "Confirm a behavior, tool, target and bot selection." });
      const { behavior, botId, tool, target, stepUp } = parsed.data;
      if (botId !== null) {
        const owner = deps.ownerOf(botId);
        if (!owner || !same(owner, me)) return json(res, 404, { error: "no such bot" });
      }
      const candidate = manualRuleCandidate(tool, target);
      if (!candidate) return json(res, 400, { error: "The target contains arguments that cannot be kept in a rule." });
      const input = { ...candidate, ownerId: me, botId, behavior, manual: true as const };
      const prior = deps.store.matchingRule(input);
      const detail = { op: "create", botId, behavior, tool: candidate.tool, scope: candidate.scope, ...(candidate.destructive ? { destructive: candidate.destructive } : {}) };
      if (behavior === "allow" && !standingGrantsAllowed()) return json(res, 403, ORG_ALWAYS_ALLOW_OFF);
      if (behavior === "allow" || (behavior === "ask" && prior?.behavior === "deny")) {
        const refused = deps.stepUp?.(auth, me, behavior === "allow" ? "approval-rules.allow" : "rules.remove", detail, stepUp);
        if (refused) return json(res, refused.status, refused.body);
      }
      const rule = deps.store.add(input);
      deps.audit({ action: "approval.rule.create", botId: botId ?? undefined, personId: me, after: { rule: rule.id, behavior } }, auth);
      if (behavior !== "allow" && prior?.behavior !== behavior) await deps.blockingRuleChanged?.(rule);
      return json(res, prior ? 200 : 201, { rule });
    }
    if (path === "/api/approval-rules/preview" && method !== "POST") return json(res, 405, { error: "POST only" });
    if (path === "/api/approval-rules/preview" && method === "POST") {
      const me = deps.manager(auth);
      if (!me) return json(res, 403, { error: "Sign in to draft an approval rule." });
      const parsed = previewSchema.safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "Enter a sentence describing the rule." });
      return json(res, 200, recognizeOwnerRule(parsed.data.sentence, deps.ownedBots(me)));
    }
    if (path === "/api/approval-rules/default" && method !== "GET" && method !== "PUT") return json(res, 405, { error: "GET or PUT only" });
    if (path === "/api/approval-rules/default" && (method === "GET" || method === "PUT")) {
      res.setHeader("cache-control", "no-store");
      const me = deps.manager(auth);
      if (!me) return json(res, 403, { error: "Sign in to manage your default approval mode." });
      const previous = deps.store.defaultMode(me) ?? null;
      if (method === "GET") return json(res, 200, { mode: previous });
      const parsed = defaultModeSchema.safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "mode must be ask, auto, full or null" });
      const { mode, stepUp } = parsed.data;
      // Re-read after the HTTP body arrives, in case another request changed it.
      const before = deps.store.defaultMode(me) ?? null;
      if (before !== mode) {
        if (mode !== "ask" && !(before === "full" && mode === "auto")) {
          const refused = deps.stepUp?.(auth, me, "approval-mode", { op: "person-default", mode, before }, stepUp);
          if (refused) return json(res, refused.status, refused.body);
        }
        if (deps.changeDefaultMode) await deps.changeDefaultMode(me, mode);
        else deps.store.setDefaultMode(me, mode);
        deps.audit({ action: "approval.mode.default", personId: me, before: { mode: before }, after: { mode } }, auth);
      }
      return json(res, 200, { mode: deps.store.defaultMode(me) ?? null });
    }
    const follow = /^\/api\/approval-rules\/default\/([\w-]+)$/.exec(path);
    if (follow && method !== "PUT") return json(res, 405, { error: "PUT only" });
    if (follow && method === "PUT" && deps.followDefault) {
      const me = deps.manager(auth);
      if (!me) return json(res, 403, { error: "Sign in to manage your default approval mode." });
      const body = z.strictObject({ stepUp: z.unknown().optional() }).safeParse((await readBody(req)) ?? {});
      if (!body.success) return json(res, 400, { error: "Invalid request." });
      const { status, body: result } = await deps.followDefault(auth, me, follow[1]!, body.data.stepUp);
      return json(res, status, result);
    }
    if (path === "/api/approval-rules" && method === "GET") {
      res.setHeader("cache-control", "no-store");
      const me = deps.manager(auth);
      if (!me) return json(res, 403, { error: "Sign in to see your approval rules." });
      const botId = url.searchParams.get("botId") ?? undefined;
      const owned = !botId || deps.ownedBots(me).some((bot) => bot.id === botId);
      if (botId && !owned && !deps.managesBot?.(me, botId)) return json(res, 404, { error: "no such bot" });
      const named = (rows: OwnerRule[]) => rows.map((row) => {
        const name = row.botId && deps.botName ? deps.botName(row.botId) : undefined;
        return name ? { ...row, botName: name } : row;
      });
      // 2026-10-21 an Always allow saved on an admin's card of this
      // bot by someone else is listed too, to remove (never to edit)
      const shared = botId ? (deps.sharedBotRules?.(me, botId) ?? []).filter((row) => !same(row.ownerId, me)) : [];
      const own = owned ? deps.store.rulesOf(me, botId) : deps.store.rulesOf(me).filter((row) => row.botId === botId);
      return json(res, 200, { rules: [
        ...named([...own, ...(owned ? legacyRules(me, botId) : [])]),
        ...named(shared).map(({ ownerId, scope, ...row }) => {
          // review of #938: the saver by name only, never their id, and
          // never the real folder (the card's words already say what it is)
          const savedBy = deps.personName?.(ownerId);
          const { cwd: _folder, ...visible } = scope;
          return { ...row, scope: visible, byOther: true as const, ...(savedBy ? { savedBy } : {}) };
        }),
      ] });
    }

    // each route sits beside its method guard (scripts/tool-policy/route-inventory.ts)
    const rule = /^\/api\/approval-rules\/([\w-]+)$/.exec(path);
    if (rule && method !== "PATCH" && method !== "DELETE") return json(res, 405, { error: "PATCH or DELETE only" });
    if (rule && (method === "PATCH" || method === "DELETE")) {
      const me = deps.manager(auth);
      if (!me) return json(res, 403, { error: "Sign in to change your approval rules." });
      const body = (await readBody(req)) ?? {};
      if (body.behavior !== undefined && !isRuleBehavior(body.behavior)) return json(res, 400, { error: "behavior must be allow, ask or deny" });
      if (body.description !== undefined && typeof body.description !== "string") return json(res, 400, { error: "description must be text" });
      if (body.botId !== undefined && body.botId !== null && (typeof body.botId !== "string" || !deps.ownedBots(me).some((bot) => bot.id === body.botId))) {
        return json(res, 400, { error: "a rule applies to one of your bots, or to all of them" });
      }
      if (body.outside !== undefined && typeof body.outside !== "boolean") return json(res, 400, { error: "outside must be true or false" });
      const id = rule[1]!;
      const legacy = parseLegacyRuleId(id);
      if (legacy) {
        const bot = deps.ownedBots(me).find((candidate) => candidate.id === legacy.botId);
        if (!bot || !(bot.alwaysAllow ?? []).includes(legacy.key)) return json(res, 404, { error: "no such rule" });
        let converted: OwnerRule | null = null;
        // an earlier per-bot Allow made a rule for every bot widens it
        if (method === "PATCH" && (body.botId === null || body.outside === true) && deps.stepUp) {
          const refused = deps.stepUp(auth, me, "approval-rules.allow", { id, behavior: isRuleBehavior(body.behavior) ? body.behavior : "allow", ...(body.botId === null ? { botId: null } : {}), ...(body.outside === true ? { outside: true } : {}), legacy: true }, body.stepUp);
          if (refused) return json(res, refused.status, refused.body);
        }
        // 2026-10-21: no allow rule is made while the organization turned
        // Always allow off (server/rules/custom-rules-org.ts)
        if (method === "PATCH" && (body.behavior ?? "allow") === "allow" && !standingGrantsAllowed()) return json(res, 403, ORG_ALWAYS_ALLOW_OFF);
        if (method === "PATCH") {
          // editing an earlier rule makes it this person's own rule
          if (!legacy.key.startsWith("mcp:")) return json(res, 400, { error: "This rule is about another bot or room; remove it instead." });
          converted = deps.store.add({
            ownerId: me,
            botId: body.botId === undefined ? bot.id : body.botId as string | null,
            tool: legacy.key.slice(4).toLowerCase(),
            scope: {},
            behavior: isRuleBehavior(body.behavior) ? body.behavior : "allow",
            description: typeof body.description === "string" && body.description.trim() ? body.description.trim() : deps.describeLegacy(legacy.key, me),
            ...(body.outside === true ? { outside: true as const } : {}),
          });
        }
        deps.revokeLegacy(bot.id, legacy.key);
        deps.audit({
          action: converted ? "approval.rule.update" : "approval.rule.remove", botId: bot.id, personId: me,
          before: { key: legacy.key }, ...(converted ? { after: { rule: converted.id, behavior: converted.behavior } } : {}),
        }, auth);
        return json(res, 200, converted ? { rule: converted } : { ok: true });
      }
      const existing = deps.store.rulesOf(me).find((candidate) => candidate.id === id);
      // removing a deny or ask rule, or making one ask less, loosens
      const loosensGuard = existing && existing.behavior !== "allow" && (method === "DELETE" ||
        (isRuleBehavior(body.behavior) && body.behavior !== existing.behavior && !(existing.behavior === "ask" && body.behavior === "deny")) ||
        body.anyTarget === true || (body.botId !== undefined && body.botId !== existing.botId));
      if (loosensGuard && deps.stepUp && !(method === "PATCH" && body.behavior === "allow")) {
        const refused = deps.stepUp(auth, me, "rules.remove", {
          op: method === "DELETE" ? "remove-owner-rule" : "update-owner-rule", id,
          ...(method === "PATCH" ? {
            ...(isRuleBehavior(body.behavior) ? { behavior: body.behavior } : {}),
            ...(body.botId !== undefined ? { botId: body.botId } : {}),
            ...(body.anyTarget === true ? { anyTarget: true } : {}),
          } : {}),
        }, body.stepUp);
        if (refused) return json(res, refused.status, refused.body);
      }
      if (method === "DELETE") {
        // 2026-10-21 the bot's owner or an admin removes an Always
        // allow someone else saved on an admin's card of that bot
        const shared = existing ? undefined : deps.store.adminRuleById(id);
        if (shared?.botId && deps.sharedBotRules?.(me, shared.botId).some((row) => row.id === id && !same(row.ownerId, me))) {
          if (!deps.store.remove(shared.ownerId, id)) return json(res, 404, { error: "no such rule" });
          deps.audit({ action: "approval.rule.remove", botId: shared.botId, personId: me, before: { rule: id } }, auth);
          return json(res, 200, { ok: true });
        }
        if (!deps.store.remove(me, id)) return json(res, 404, { error: "no such rule" });
        deps.audit({ action: "approval.rule.remove", personId: me, before: { rule: id } }, auth);
        return json(res, 200, { ok: true });
      }
      const current = deps.store.rulesOf(me).find((rule) => rule.id === id);
      const widensScope = (body.anyTarget === true && Object.keys(current?.scope ?? {}).length > 0)
        || (body.botId !== undefined && body.botId !== current?.botId);
      const widens = (body.behavior ?? current?.behavior) === "allow"
        && (current?.behavior !== "allow" || widensScope || (body.outside === true && !current?.outside));
      if (current && widens && !standingGrantsAllowed()) return json(res, 403, ORG_ALWAYS_ALLOW_OFF);
      if (current && widens && deps.stepUp) {
        const refused = deps.stepUp(auth, me, "approval-rules.allow", {
          id,
          ...(isRuleBehavior(body.behavior) ? { behavior: body.behavior } : {}),
          ...(body.botId !== undefined ? { botId: body.botId } : {}),
          ...(body.anyTarget === true ? { anyTarget: true } : {}),
          ...(body.outside === true ? { outside: true } : {}),
        }, body.stepUp);
        if (refused) return json(res, refused.status, refused.body);
      }
      const updated = deps.store.update(me, id, {
        ...(isRuleBehavior(body.behavior) ? { behavior: body.behavior } : {}),
        ...(typeof body.description === "string" ? { description: body.description } : {}),
        ...(body.botId !== undefined ? { botId: body.botId as string | null } : {}),
        ...(body.anyTarget === true ? { anyTarget: true } : {}),
        ...(typeof body.outside === "boolean" ? { outside: body.outside } : {}),
      });
      if (!updated) return json(res, 404, { error: "no such rule" });
      deps.audit({ action: "approval.rule.update", personId: me, after: { rule: updated.id, behavior: updated.behavior, ...(typeof body.outside === "boolean" ? { outside: updated.outside === true } : {}) } }, auth);
      if (updated.manual && updated.behavior !== "allow" && (updated.behavior !== current?.behavior || widensScope)) {
        await deps.blockingRuleChanged?.(updated);
      }
      return json(res, 200, { rule: updated });
    }

    return PASS;
  };
}
