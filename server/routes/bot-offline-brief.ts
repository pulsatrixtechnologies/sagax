// The offline brief of one bot (#6579, lot 2 of #5951): what a turn needs of
// a bot the person keeps on this computer while the organization server is
// down. Its soul, its rules (RULES.md and the rule sets), the first lines of
// its memory as the turn reads them (loadMemory's cut), the names of its
// skills and the model it runs on. The organization server computes it and
// the desktop keeps it in this computer's Sagax data folder (server/
// offline-brief-store.ts) as a file only the person can read.
//
//   GET /api/bots/:id/offline-brief
//
// The gate is bot.use, the rule of the bot's own list and of the routes
// wired with mayUseBot: the person's own bots and the bots shared with them,
// 404 for any other bot. No secrets travel: the brief goes through
// redactSecretsInText, the same redaction as memory written to disk. Nothing
// here changes any behaviour; the desktop store is the only reader so far.

import { z } from "zod";

import { canOnBot, type BotFacts, type Viewer } from "../auth/authz.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { effectiveBotOwner, recordedBotOwner } from "../bots/bot-owner.ts";
import { cleanBotGrants, grantsFromDirect } from "../store.ts";
import { redactSecretsInText } from "../redact.ts";
import { resolveBotSkills } from "../skills/skills.ts";
import { rulesSystemPrompt } from "../workspace/workspace-files.ts";
import { loadMemory } from "../workspace/workspace.ts";
import { hashMemoryText } from "../memory/memory-store.ts";
import { PASS, type RouteHandler } from "./table.ts";

/** A bot record as the brief reads it: ownership, grants and the model. */
export interface OfflineBriefBot {
  id: string;
  soul?: string;
  memoryEnabled?: boolean;
  ownerUserId?: unknown;
  grants?: unknown;
  directGrants?: unknown;
  createdAt?: unknown;
  modelSelection?: { instanceId: string; model: string; effort?: string };
}

export interface OfflineBriefRouteDeps {
  /** The bot record for an id, or nothing when there is none. */
  bot(id: string): OfflineBriefBot | null | undefined;
  /** The owner id of the operator at this computer, for a record with no
   * recorded owner. */
  localOperatorId(): string;
  /** The authz viewer behind a request, or undefined for the operator at
   * this computer. Absent: only the operator reads a brief (a solo server's
   * own routes), a signed-in person is refused. */
  viewerOf(auth: RequestAuth): Viewer | undefined;
  /** The bot's owner and grants, as the authz layer reads them. Absent: the
   * reading below (the same one index.ts's botFacts makes). */
  botFacts?(bot: OfflineBriefBot): BotFacts;
}

/** What the brief carries, one entry per part of the bot (a future Settings
 * view shows it per bot; D-20261212-122 holds that view). */
export interface OfflineBriefCarries {
  soul: boolean;
  rules: boolean;
  memory: boolean;
  skills: number;
  model: boolean;
}

/** The brief: what a turn reads of this bot, secrets masked, plus the date
 * it was computed and the hash of exactly these bytes (sha256 of the whole
 * answer without the hash), which the desktop store keeps with the file. */
export interface OfflineBrief {
  version: 1;
  botId: string;
  computedAt: string;
  carries: OfflineBriefCarries;
  soul: string;
  /** The rules exactly as a turn's prompt carries them (RULES.md and the
   * rule sets), comments removed. Empty when the bot keeps no rules. */
  rules: string;
  /** The first lines of MEMORY.md as a turn loads them (empty when the bot
   * keeps no memory or its memory is off). */
  memory: string;
  memoryTruncated: boolean;
  /** The names of the skills on for the bot, in the order its prompt lists
   * them; descriptions and bodies stay on the server. */
  skillNames: string[];
  model: { instanceId: string; model: string; effort?: string } | null;
  hash: string;
}

/** The bot's grants, read exactly as index.ts's botFacts reads them: the
 * stored grants, else a pre-grants record's directGrants as use grants. */
export function offlineBriefBotFacts(bot: OfflineBriefBot, localOperatorId: string): BotFacts {
  const grants = Array.isArray(bot.grants)
    ? cleanBotGrants(bot.grants)
    : grantsFromDirect(
      Array.isArray(bot.directGrants) ? bot.directGrants.filter((id): id is string => typeof id === "string") : [],
      recordedBotOwner(bot),
      typeof bot.createdAt === "number" ? bot.createdAt : 0,
    );
  return { ownerPrincipalId: effectiveBotOwner(bot, localOperatorId), grants, sections: [] };
}

/** The names of a bot's skills exactly as its prompt index lists them: the
 * enabled ones whose invocation the model may call. */
export function offlineBriefSkillNames(botId: string): string[] {
  return resolveBotSkills(botId, undefined)
    .filter((skill) => skill.enabled && skill.disableModelInvocation !== true)
    .map((skill) => skill.name);
}

/** The brief for one bot, secrets masked. Assumes the caller passed the
 * gate; the route checks it first. */
export function buildOfflineBrief(bot: OfflineBriefBot, now: () => Date = () => new Date()): OfflineBrief {
  const scrub = (text: string) => redactSecretsInText(text);
  const rules = rulesSystemPrompt(bot.id);
  const memory = bot.memoryEnabled === false ? null : loadMemory(bot.id);
  const selection = bot.modelSelection;
  const skillNames = offlineBriefSkillNames(bot.id);
  const carries: OfflineBriefCarries = {
    soul: Boolean(bot.soul?.trim()),
    rules: Boolean(rules.trim()),
    memory: Boolean(memory?.text.trim()),
    skills: skillNames.length,
    model: Boolean(selection?.model),
  };
  const brief = {
    version: 1 as const,
    botId: bot.id,
    computedAt: now().toISOString(),
    carries,
    soul: bot.soul?.trim() ? scrub(bot.soul.trim()) : "",
    rules: rules.trim() ? scrub(rules.trim()) : "",
    memory: memory?.text ? scrub(memory.text) : "",
    memoryTruncated: memory?.truncated === true,
    skillNames,
    model: selection?.model
      ? { instanceId: selection.instanceId, model: selection.model, ...(selection.effort ? { effort: selection.effort } : {}) }
      : null,
    hash: "",
  };
  return { ...brief, hash: hashMemoryText(JSON.stringify(brief)) };
}

const BRIEF_ID = z.string().min(1).max(120);

export function createBotOfflineBriefRoutes(deps: OfflineBriefRouteDeps): RouteHandler {
  return async ({ res, path, method, auth, json }) => {
    const m = path.match(/^\/api\/bots\/([\w-]+)\/offline-brief$/);
    if (!m || !BRIEF_ID.safeParse(m[1]).success) return PASS;
    const botId = m[1]!;
    const bot = deps.bot(botId);
    // A bot the caller cannot use is no such bot, as everywhere else: the
    // answer never says whether it exists behind someone else's door.
    if (!bot) return json(res, 404, { error: "no such bot", code: "no_such_bot" });
    const facts = deps.botFacts ? deps.botFacts(bot) : offlineBriefBotFacts(bot, deps.localOperatorId());
    const viewer = deps.viewerOf(auth);
    // The bot.use rule: their own bots and the bots shared with them. A
    // session with no viewer behind it (no directory) holds nothing.
    if (!viewer ? auth.kind !== "loopback" || auth.trust === "service" : !canOnBot(viewer, "bot.use", facts)) {
      return json(res, 404, { error: "no such bot", code: "no_such_bot" });
    }
    if (method !== "GET") return json(res, 405, { error: "the offline brief is read with GET", code: "method_not_allowed" });
    return json(res, 200, buildOfflineBrief(bot));
  };
}