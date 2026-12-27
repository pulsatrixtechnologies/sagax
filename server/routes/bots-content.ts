import { skillUsage } from "../skills/skill-usage.ts";
/**
 * Bots content HTTP routes (#1388 wave 3 B2): bot skills, the skills library,
 * and per-bot library assignment. Plugins, zip, persona Rules and Files already
 * live in their own route modules (bot-plugins, bot-zip, bot-rules, bot-workspace).
 *
 * Registered in ROUTES after the auth gate. Never imports server/index.ts.
 */
import { z } from "zod";

import type { GithubCredential } from "../github/github-access.ts";
import { githubSkillFetch } from "../github/github-access.ts";
import { botSkillTemplateSchema } from "../bots/new-bot-defaults.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { fetchSkillFromSource } from "../skills/skill-fetch.ts";
import { skillImportSummary } from "../skills/skill-folder.ts";
import {
  acceptBotSkillReview,
  acceptLibrarySkillReview,
  afterBotSkillRemoved,
  afterLibrarySkillPersonSave,
  afterLibrarySkillRemoved,
  botSkillFolder,
  ensureBotReviewedSnapshot,
  librarySkillFolder,
  loadBotSkillEditor,
  loadLibrarySkillEditor,
  readSkillFolderFile,
  revertBotSkillReview,
  revertLibrarySkillReview,
  updateBotSkillByPerson,
} from "../skills/skill-person-edit.ts";
import type { PersonalSkills } from "../skills/personal-skills.ts";
import { changePersonalLink, linked, setSharedSkillForBot } from "../skills/skill-links.ts";
import { remainingPlaces, skillOverview } from "../skills/skill-overview.ts";
import { botsUsingSharedSkill } from "../skills/skill-share.ts";
import {
  installLibrarySkill,
  listLibrarySkills,
  readLibrarySkillFile,
  readSkillLibraryIndex,
  setLibrarySkillReviewState,
  settleLibrarySkillRenames,
  updateLibrarySkill,
  deleteLibrarySkill,
} from "../skills/skill-library.ts";
import {
  installSkill,
  listBotSkillsWithOrigin,
  listSkillHistory,
  listSkills,
  removeSkill,
  restoreSkillVersion,
  setSkillEnabled,
  type SkillListing,
  type StagedSkillWrite,
} from "../skills/skills.ts";
import { unshadowedNativeSkills } from "../skills/native-skills.ts";
import { archiveOrphanSkillDir, listBotOrphanSkillDirs, reimportOrphanSkillDir } from "../skills/skill-orphans.ts";
import { setNativeSkillEnabled } from "../skills/native-skill-choices.ts";
import type { BotRecord } from "../store.ts";
import { composeSkillMd, parseSkillMd, scanSkillText } from "../../shared/skill-md.ts";
import { permissionRefusal, type PermissionKey } from "../../shared/permissions.ts";
import type { SkillsLibrarySkillWire } from "../../shared/wire.ts";
import type { GitHubSkillOrigin, OrphanSkillSummary } from "../../shared/skill-import.ts";
import { PASS, type RouteContext, type RouteHandler } from "./table.ts";

export interface BotsContentStore {
  readonly bots: readonly BotRecord[];
  bot(id: string): BotRecord | null | undefined;
  patchBot(id: string, patch: Record<string, unknown>): BotRecord | null | undefined;
  /** Present when the route merges engine-native skills for a thread's folder. */
  activePath?(threadId: string): Parameters<typeof skillUsage>[0];
  isConfidentialThread?(threadId: string): boolean;
  taskByThread?(botId: string, threadId: string): { cwd?: string | null; ownerPrincipalId?: string } | undefined;
}

export interface BotsContentRouteDeps {
  store: BotsContentStore;
  identity: { kind: "solo" | "perspicax" };
  /** features.skillsLibrary (and any other cfg the flag needs). */
  skillsLibraryEnabled: () => boolean;
  /** Who may read (change false) or change a bot's skills. */
  botSkillsRefusal: (
    auth: RequestAuth,
    botId: string,
    change: boolean,
  ) => { status: number; body: Record<string, unknown> } | null;
  sessionPrincipal: (auth: RequestAuth) => string | null | undefined;
  effectiveBotOwner: (bot: { ownerUserId?: unknown }) => string;
  localPrincipalId: () => string;
  samePerson: (a: string | null | undefined, b: string | null | undefined) => boolean;
  personalSkills?: PersonalSkills;
  skillAuthor?: (principal: string) => string | undefined;
  /** Legacy list when the skills library feature is off. */
  listBotSkills: (bot: BotRecord) => readonly SkillListing[];
  /** Skills the bot's engine loads by itself for turns in this thread's folder. */
  listNativeBotSkills?: (bot: BotRecord, threadId: string) => ReadonlyArray<SkillListing & { origin: "native" }>;
  /** Folder a thread's turns run in; null when pinned to none. */
  threadFolder?: (bot: BotRecord, threadId: string) => string | null;
  listStagedSkillWrites: (botId: string) => readonly StagedSkillWrite[];
  stagedSkillListing: (staged: StagedSkillWrite) => Record<string, unknown>;
  /** #3400: where a staged learning's open card sits in the chat (the
   * Knowledge tab answers that card, or opens the chat at it). */
  stagedSkillCard?: (botId: string, stagedId: string) => { threadId: string; requestId: string; messageId: string } | null;
  githubCredentialsFor: (actor: string | null | undefined) => readonly GithubCredential[];
  computerOwner: (auth: RequestAuth) => boolean;
  callerCan: (auth: RequestAuth, key: PermissionKey) => boolean;
  /** Plugin that owns a library skill name, or null when the skill is private. */
  pluginSkillSource: (name: string) => { name: string; marketplace: string } | null;
  /** #4504: an installed skill's update fields (updateKey, versions, notes). */
  skillUpdateFields?: (place: { scope: "bot" | "me" | "installation"; target: string }, skill: { name: string; importedAt: string; github?: GitHubSkillOrigin }) => Record<string, unknown>;
}

function listLibrarySkillsForResponse(store: BotsContentStore, deps: BotsContentRouteDeps): SkillsLibrarySkillWire[] {
  const index = readSkillLibraryIndex();
  const skills: SkillsLibrarySkillWire[] = listLibrarySkills()
    .map((listing): SkillsLibrarySkillWire => ({
      name: listing.name,
      description: listing.description,
      source: listing.source,
      enabled: listing.enabled,
      tags: listing.tags ?? [],
      version: index[listing.name]?.package?.release ?? listing.version ?? null,
      importedAt: listing.importedAt,
      ...(listing.license ? { license: listing.license } : {}),
      ...(listing.compatibility ? { compatibility: listing.compatibility } : {}),
      warnings: listing.warnings,
      assignedBots: store.bots
        .filter((entry) => entry.assignedSkills?.includes(listing.name))
        .map((entry) => ({ id: entry.id, name: entry.name })),
      ...deps.skillUpdateFields?.({ scope: "installation", target: "installation" }, listing),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return skills;
}

/** One bot's skill on or off (PATCH /api/bots/:id/skills/:name): a shared skill by this bot's link alone (#9759), one the
 * engine loads by its per-bot choice, else the bot's own copy. */
function switchBotSkill(deps: BotsContentRouteDeps, auth: RequestAuth, botId: string, name: string, enabled: boolean): { status: number; body: Record<string, unknown> } {
  const { store, identity, personalSkills, listNativeBotSkills } = deps;
  const bot = store.bot(botId);
  const engineSkill = () => bot && listNativeBotSkills?.(bot, bot.threadId).find((skill) => skill.name === name);
  const engineLoadsIt = Boolean(engineSkill());
  if (bot && deps.skillsLibraryEnabled()) {
    const person = identity.kind === "solo" ? deps.localPrincipalId() : deps.sessionPrincipal(auth);
    const own = person && (identity.kind === "solo" || deps.samePerson(person, deps.effectiveBotOwner(bot)));
    const shared = setSharedSkillForBot({
      bot, name, enabled, engineLoadsIt,
      ...(own && personalSkills ? { mine: { library: personalSkills, person } } : {}),
      assign: (skills) => { store.patchBot(bot.id, { assignedSkills: skills }); },
    });
    if (shared) return { status: "error" in shared ? 409 : 200, body: shared };
  }
  if (bot && engineLoadsIt) {
    const result = setNativeSkillEnabled(bot.id, name, enabled);
    if ("error" in result) return { status: 409, body: { error: result.error } };
    const skill = engineSkill();
    return skill ? { status: 200, body: { skill } } : { status: 404, body: { error: "no such skill" } };
  }
  const result = setSkillEnabled(botId, name, enabled);
  return "error" in result ? { status: 404, body: { error: result.error } } : { status: 200, body: { skill: result } };
}

/** Every bot assigned the library skill `from` is assigned `to` instead. Safe to run twice. */
function moveLibraryAssignments(store: BotsContentStore, from: string, to: string) {
  for (const entry of store.bots) {
    if (entry.assignedSkills?.includes(from)) store.patchBot(entry.id, { assignedSkills: [...new Set(entry.assignedSkills.map((skill) => (skill === from ? to : skill)))] });
  }
}

/** An orphaned skill folder blocks the import of its name (#10561): the
 * bot's owner re-imports it or archives it aside; no administrator. */
async function handleOrphanRecover(
  match: RegExpMatchArray,
  method: string,
  deps: BotsContentRouteDeps,
  ctx: Pick<RouteContext, "req" | "res" | "readBody" | "json">,
): Promise<boolean> {
  const { req, res, readBody, json } = ctx;
  if (method !== "POST") return false;
  if (!deps.store.bot(match[1]!)) { json(res, 404, { error: "no such bot" }); return true; }
  const parsed = z.strictObject({ action: z.enum(["archive", "reimport"]) }).safeParse(await readBody(req));
  if (!parsed.success) { json(res, 400, { error: 'action must be "archive" or "reimport"' }); return true; }
  if (parsed.data.action === "archive") {
    const result = archiveOrphanSkillDir(match[1]!, match[2]!);
    if ("error" in result) { json(res, result.notFound ? 404 : 422, { error: result.error }); return true; }
    json(res, 200, { ok: true, archived: true, ...("unlinkedSymlink" in result ? { unlinkedSymlink: true } : {}) });
    return true;
  }
  const result = reimportOrphanSkillDir(match[1]!, match[2]!);
  if ("error" in result) { json(res, result.notFound ? 404 : 422, { error: result.error }); return true; }
  json(res, 201, { ok: true, skill: result.skill, skipped: result.skipped, archivedOriginal: result.archivedOriginal });
  return true;
}

const ORPHAN_RECOVER_PATH = /^\/api\/bots\/([\w-]+)\/skills\/orphans\/([a-zA-Z0-9-]+)\/recover$/;

/** Every bot skill path this file owns, one pattern for the refusal gate and
 * the handler: a path the handler answers must pass the first gate too, or the
 * request is dropped before any handler runs. */
const BOT_SKILL_PATH = /^\/api\/bots\/([\w-]+)\/(?:skill-template|skills(?:\/[a-z0-9-]+(?:\/(?:review|files|history(?:\/restore)?))?|\/orphans\/[a-zA-Z0-9-]+\/recover)?|skills-library)$/;

export function createBotsContentRoutes(deps: BotsContentRouteDeps): RouteHandler {
  const moveAssignments = (from: string, to: string) => moveLibraryAssignments(deps.store, from, to);
  /** A rename the library noted and nobody finished (the app stopped part way, or another path renamed the skill) is
   * finished when the app starts and before each request here, so no bot keeps a name the library no longer has. One
   * that cannot be finished yet is tried again at the next request. */
  const settlePendingRenames = () => {
    try { settleLibrarySkillRenames(moveAssignments); } catch (error) { console.warn("[skills] a skill rename is not finished yet:", error); }
  };
  settlePendingRenames();
  return async ({ req, res, url, path, method, auth, json, readBody }) => {
    if (method === "GET" && path === "/api/skills") {
      return json(res, 400, { error: "Choose a bot and use GET /api/bots/:botId/skills." });
    }
    const botSkillGate = BOT_SKILL_PATH.exec(path);
    const libraryGate = path === "/api/skills-library" || /^\/api\/skills-library\/[a-z0-9-]+(?:\/(?:review|files))?$/.test(path);
    if (!botSkillGate && !libraryGate) return PASS;
    settlePendingRenames();

    const {
      store,
      identity,
      skillsLibraryEnabled,
      botSkillsRefusal,
      sessionPrincipal,
      effectiveBotOwner,
      localPrincipalId,
      samePerson,
      personalSkills,
      listBotSkills,
      listNativeBotSkills,
      listStagedSkillWrites: listStaged,
      stagedSkillListing: listingOfStaged,
      stagedSkillCard,
      githubCredentialsFor,
      computerOwner,
      callerCan,
      pluginSkillSource,
    } = deps;

    // #3400: each staged learning with the card the person answers.
    const stagedSkillListing = (staged: StagedSkillWrite): Record<string, unknown> => {
      const listing = listingOfStaged(staged);
      const card = stagedSkillCard?.(botSkillGate?.[1] ?? "", staged.id);
      return card ? { ...listing, card: { threadId: card.threadId, requestId: card.requestId, messageId: card.messageId } } : listing;
    };

    // A per-bot skill the library sweep moved (a restored workspace, a skill
    // added while the app was closed) stays this bot's by assignment: its
    // GET and files read the library copy, like readBotSkillFile does for
    // turns. A private skill of the same name still wins.
    const assignedLibrarySkill = (botId: string, name: string): boolean => {
      if (!skillsLibraryEnabled()) return false;
      if (!(store.bot(botId)?.assignedSkills ?? []).includes(name)) return false;
      return !listSkills(botId).some((skill) => skill.name === name);
    };

    if (botSkillGate) {
      const refused = botSkillsRefusal(auth, botSkillGate[1]!, method !== "GET");
      if (refused) return json(res, refused.status, refused.body);
    }

    const author = () => {
      const principal = sessionPrincipal(auth) ?? (identity.kind === "solo" ? localPrincipalId() : undefined);
      return principal ? deps.skillAuthor?.(principal) : undefined;
    };
    let m: RegExpMatchArray | null;

    m = path.match(ORPHAN_RECOVER_PATH);
    if (m && await handleOrphanRecover(m, method, deps, { req, res, readBody, json })) return;

    m = path.match(/^\/api\/bots\/([\w-]+)\/skill-template$/);
    if (m && method === "POST") {
      if (!store.bot(m[1])) return json(res, 404, { error: "no such bot" });
      const checked = botSkillTemplateSchema.extend({ template: z.boolean().optional() }).safeParse(await readBody(req));
      if (!checked.success) return json(res, 400, { error: checked.error.message });
      const input = checked.data;
      const parsed = parseSkillMd(input.text);
      if ("error" in parsed || parsed.name !== input.name) return json(res, 400, { error: "Skill name does not match its contents" });
      const installed = installSkill(m[1], input.source, [{ path: "SKILL.md", content: input.text }], undefined, false, { authorName: author(), template: input.template ?? input.source === "template" });
      if ("error" in installed) return json(res, 422, { error: installed.error });
      if (input.enabled) {
        const enabled = setSkillEnabled(m[1], input.name, true);
        if ("error" in enabled) return json(res, 422, { error: enabled.error });
      }
      return json(res, 201, { installed });
    }

    m = path.match(/^\/api\/bots\/([\w-]+)\/skills$/);
    if (m && method === "GET") {
      const bot = store.bot(m[1]);
      if (!bot) return json(res, 404, { error: "no such bot" });
      // The thread names a folder on disk: only one of this bot's own threads may pick it.
      const asked = url.searchParams.get("threadId");
      const threadId = asked && store.taskByThread?.(bot.id, asked) ? asked : bot.threadId;
      const usageOnly = url.searchParams.get("usage") === "1";
      if (usageOnly && (!asked || asked !== threadId)) return json(res, 404, { error: "Unknown conversation" });
      const owner = store.taskByThread?.(bot.id, threadId)?.ownerPrincipalId ?? effectiveBotOwner(bot);
      const visible = identity.kind === "solo" || samePerson(sessionPrincipal(auth), owner);
      const usage = skillUsage(visible && !store.isConfidentialThread?.(threadId) ? store.activePath?.(threadId) ?? [] : []);
      if (usageOnly) return json(res, 200, { usage: Object.fromEntries(usage) });
      // The orphan scan walks the skills folder; only the listing answers for it.
      const orphans: OrphanSkillSummary[] = listBotOrphanSkillDirs(bot.id)
        .map(({ name, hasSkillMd, fileCount, unsafe }) => ({ name, hasSkillMd, fileCount, unsafe }));
      const counted = <T extends { name: string }>(skill: T) => ({ ...skill, uses: usage.get(skill.name) ?? 0 });
      const natives = listNativeBotSkills?.(bot, threadId) ?? [];
      if (skillsLibraryEnabled()) {
        const person = identity.kind === "perspicax"
          ? sessionPrincipal(auth) ?? effectiveBotOwner(bot)
          : localPrincipalId();
        const personBots = person
          ? store.bots.filter((entry) => identity.kind !== "perspicax" || samePerson(effectiveBotOwner(entry), person))
            .map((entry) => ({ id: entry.id, name: entry.name, ownerUserId: effectiveBotOwner(entry), assignedSkills: entry.assignedSkills }))
          : [];
        const personal = person && personalSkills ? personalSkills.list(person) : [];
        const index = person && personalSkills ? readSkillLibraryIndex(personalSkills.root(person)) : {};
        const meSkills = personal.filter(skill => linked(index[skill.name], bot.id));
        const { skills, library } = listBotSkillsWithOrigin(
          m[1]!,
          bot.assignedSkills,
          meSkills,
          (name, origin) => origin === "me"
            ? botsUsingSharedSkill({ name, scope: "me", bots: personBots.filter(b => linked(index[name], b.id)), personId: person })
            : store.bots.filter((entry) => entry.assignedSkills?.includes(name)).map((entry) => ({ id: entry.id, name: entry.name })),
          natives,
        );
        const fields = deps.skillUpdateFields;
        const available = personal.filter(s => !linked(index[s.name], bot.id) && !skills.some(row => row.name === s.name))
          .map(({ name, description }) => ({ name, description, personal: true }));
        return json(res, 200, {
          ...skillOverview(bot.id, (fields ? skills.map((skill) => skill.origin === "native" ? skill : {
            ...skill,
            ...fields(skill.origin === "me" ? { scope: "me", target: "me" } : skill.origin === "library" ? { scope: "installation", target: "installation" } : { scope: "bot", target: bot.id }, skill),
          }) : skills).map(counted), bot.assignedSkills),
          library: [...available, ...library],
          assignedSkills: bot.assignedSkills,
          staged: listStaged(m[1]).map(stagedSkillListing),
          ...(orphans.length ? { orphans } : {}),
        });
      }
      const own = listBotSkills(bot);
      const rows = own.map((skill) => deps.skillUpdateFields
        ? { ...skill, ...deps.skillUpdateFields({ scope: "bot", target: bot.id }, skill) } : skill);
      rows.push(...unshadowedNativeSkills(own, natives));
      return json(res, 200, {
        skills: rows.map(counted),
        ...(url.searchParams.has("overview") ? { remaining: remainingPlaces(bot.id, bot.assignedSkills, rows) } : {}),
        staged: listStaged(m[1]).map(stagedSkillListing),
        ...(orphans.length ? { orphans } : {}),
      });
    }
    if (m && method === "POST") {
      if (!store.bot(m[1])) return json(res, 404, { error: "no such bot" });
      const parsed = z.object({ source: z.string().min(1).max(2000) }).safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "source must be a GitHub or skills.sh URL, or owner/repo" });
      const fetched = await fetchSkillFromSource(parsed.data.source, githubSkillFetch(githubCredentialsFor(sessionPrincipal(auth))));
      if ("error" in fetched) return json(res, 422, { error: fetched.error });
      const results = fetched.skills.map((skill) => ({ skill, result: installSkill(m![1]!, skill.source, skill.files, skill.github) }));
      const errors = results.flatMap(({ result }) => ("error" in result ? [result.error] : []));
      const done = results.flatMap(({ skill, result }) => ("error" in result ? [] : [{ skill, installed: result }]));
      if (!done.length) return json(res, 422, { error: errors.join("; ") || "nothing importable found" });
      const imported = done.map(({ skill, installed }) => skillImportSummary(installed.name, skill.files, skill.skipped));
      return json(res, 201, { installed: done.map(({ installed }) => installed), imported, errors });
    }

    m = path.match(/^\/api\/bots\/([\w-]+)\/skills\/([a-z0-9-]+)\/review$/);
    if (m && method === "POST") {
      if (!store.bot(m[1])) return json(res, 404, { error: "no such bot" });
      const parsed = z.object({ action: z.enum(["accept", "revert"]) }).safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "action must be accept or revert" });
      const result = parsed.data.action === "accept"
        ? acceptBotSkillReview(m[1]!, m[2]!)
        : revertBotSkillReview(m[1]!, m[2]!);
      if ("error" in result) return json(res, result.status, { error: result.error });
      return json(res, 200, { skill: result });
    }

    // Versions of one skill (#2610): every change by the bot or the person,
    // with the text before and after, and Restore of any of them.
    m = path.match(/^\/api\/bots\/([\w-]+)\/skills\/([a-z0-9-]+)\/history$/);
    if (m && method === "GET") {
      if (!store.bot(m[1])) return json(res, 404, { error: "no such bot" });
      return json(res, 200, { versions: listSkillHistory(m[1]!, m[2]!) });
    }
    m = path.match(/^\/api\/bots\/([\w-]+)\/skills\/([a-z0-9-]+)\/history\/restore$/);
    if (m && method === "POST") {
      if (!store.bot(m[1])) return json(res, 404, { error: "no such bot" });
      const parsed = z.object({ id: z.string().min(1).max(64), side: z.enum(["before", "after"]).optional() }).safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "id is required" });
      const result = restoreSkillVersion(m[1]!, m[2]!, parsed.data.id, parsed.data.side);
      if ("error" in result) return json(res, result.status, { error: result.error });
      ensureBotReviewedSnapshot(m[1]!, m[2]!);
      return json(res, 200, { skill: result.skill });
    }

    m = path.match(/^\/api\/bots\/([\w-]+)\/skills\/([a-z0-9-]+)\/files$/);
    if (m && method === "GET") {
      if (!store.bot(m[1])) return json(res, 404, { error: "no such bot" });
      const filePath = url.searchParams.get("path");
      const library = assignedLibrarySkill(m[1]!, m[2]!);
      const folder = library ? librarySkillFolder(m[2]!) : botSkillFolder(m[1]!, m[2]!);
      if (!filePath) {
        const payload = library ? loadLibrarySkillEditor(m[2]!, "library") : loadBotSkillEditor(m[1]!, m[2]!);
        if ("error" in payload) return json(res, payload.status, { error: payload.error });
        return json(res, 200, { files: payload.files });
      }
      const file = readSkillFolderFile(folder, filePath);
      if ("error" in file) return json(res, file.status, { error: file.error });
      if (file.kind === "text") return json(res, 200, { path: filePath, kind: file.kind, text: file.text, bytes: file.bytes });
      res.statusCode = 200;
      res.setHeader("content-type", file.contentType);
      res.setHeader("cache-control", "private, no-store");
      res.end(file.buffer);
      return;
    }

    m = path.match(/^\/api\/bots\/([\w-]+)\/skills\/([a-z0-9-]+)$/);
    if (m && method === "GET") {
      if (!store.bot(m[1])) return json(res, 404, { error: "no such bot" });
      const payload = assignedLibrarySkill(m[1]!, m[2]!) ? loadLibrarySkillEditor(m[2]!, "library") : loadBotSkillEditor(m[1]!, m[2]!);
      if ("error" in payload) return json(res, payload.status, { error: payload.error });
      return json(res, 200, payload);
    }
    if (m && method === "PUT") {
      if (!store.bot(m[1])) return json(res, 404, { error: "no such bot" });
      const parsed = z.object({
        name: z.string().min(1).max(64),
        description: z.string().min(1).max(1024),
        instructions: z.string().max(256 * 1024),
      }).strict().safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "name, description and instructions are required" });
      const result = updateBotSkillByPerson(m[1]!, m[2]!, { ...parsed.data, authorName: author() });
      if ("error" in result) return json(res, result.status, { error: result.error });
      return json(res, 200, { skill: result.skill, ...(result.renamedFrom ? { renamedFrom: result.renamedFrom } : {}) });
    }
    if (m && method === "PATCH") {
      const body = await readBody(req);
      const link = z.object({ personalLink: z.enum(["private", "me", "attach"]) }).strict().safeParse(body);
      if (link.success) {
        const target = store.bot(m[1]);
        const person = identity.kind === "solo" ? localPrincipalId() : sessionPrincipal(auth);
        if (!target || !skillsLibraryEnabled() || !personalSkills) return json(res, 404, { error: "Unavailable" });
        if (!person || (identity.kind !== "solo" && !samePerson(person, effectiveBotOwner(target)))) {
          return json(res, 403, { error: "This bot does not belong to you." });
        }
        const result = changePersonalLink(personalSkills, person, target.id, m[2]!, link.data.personalLink);
        return json(res, "error" in result ? 409 : 200, result);
      }
      const parsed = z.object({ enabled: z.boolean() }).safeParse(body);
      if (!parsed.success) return json(res, 400, { error: "enabled must be true or false" });
      const switched = switchBotSkill(deps, auth, m[1]!, m[2]!, parsed.data.enabled);
      return json(res, switched.status, switched.body);
    }
    if (m && method === "DELETE") {
      const result = removeSkill(m[1]!, m[2]!);
      if ("error" in result) return json(res, 404, { error: result.error });
      afterBotSkillRemoved(m[1]!, m[2]!);
      return json(res, 200, { ok: true });
    }

    // Skills library (features.skillsLibrary): local browse surface.
    m = path.match(/^\/api\/skills-library$/);
    if (m && method === "GET") {
      if (!skillsLibraryEnabled()) return json(res, 404, { error: "skills library is not enabled" });
      const skills = listLibrarySkillsForResponse(store, deps);
      return json(res, 200, { skills });
    }
    if (m && method === "POST") {
      if (!skillsLibraryEnabled()) return json(res, 404, { error: "skills library is not enabled" });
      const parsed = z.object({ text: z.string().min(1) }).safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "text must be the SKILL.md contents to import" });
      const skill = parseSkillMd(parsed.data.text);
      if ("error" in skill) return json(res, 400, { error: skill.error });
      const installed = installLibrarySkill({
        name: skill.name,
        instructions: parsed.data.text,
        source: "local-import",
        license: skill.license,
        compatibility: skill.compatibility,
        tags: skill.tags,
        warnings: scanSkillText(parsed.data.text),
        reviewState: "disabled",
      });
      if ("error" in installed) return json(res, 422, { error: installed.error });
      return json(res, 201, { skill: installed });
    }

    m = path.match(/^\/api\/skills-library\/([a-z0-9-]+)\/review$/);
    if (m && method === "POST") {
      if (!skillsLibraryEnabled()) return json(res, 404, { error: "skills library is not enabled" });
      if (!computerOwner(auth) && !(identity.kind === "perspicax" && callerCan(auth, "skills.library"))) {
        return json(res, 403, identity.kind === "perspicax" ? permissionRefusal("skills.library") : { error: "forbidden: only this computer's owner or an admin can change the skills library", code: "skills_library_owner_only" });
      }
      const parsed = z.object({ action: z.enum(["accept", "revert"]) }).safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "action must be accept or revert" });
      const result = parsed.data.action === "accept"
        ? acceptLibrarySkillReview(m[1]!)
        : revertLibrarySkillReview(m[1]!);
      if ("error" in result) return json(res, result.status, { error: result.error });
      return json(res, 200, { skill: result });
    }

    m = path.match(/^\/api\/skills-library\/([a-z0-9-]+)\/files$/);
    if (m && method === "GET") {
      if (!skillsLibraryEnabled()) return json(res, 404, { error: "skills library is not enabled" });
      const filePath = url.searchParams.get("path");
      const folder = librarySkillFolder(m[1]!);
      if (!filePath) {
        const payload = loadLibrarySkillEditor(m[1]!, "library");
        if ("error" in payload) return json(res, payload.status, { error: payload.error });
        return json(res, 200, { files: payload.files });
      }
      const file = readSkillFolderFile(folder, filePath);
      if ("error" in file) return json(res, file.status, { error: file.error });
      if (file.kind === "text") return json(res, 200, { path: filePath, kind: file.kind, text: file.text, bytes: file.bytes });
      res.statusCode = 200;
      res.setHeader("content-type", file.contentType);
      res.setHeader("cache-control", "private, no-store");
      res.end(file.buffer);
      return;
    }

    m = path.match(/^\/api\/skills-library\/([a-z0-9-]+)$/);
    if (m && method === "GET") {
      if (!skillsLibraryEnabled()) return json(res, 404, { error: "skills library is not enabled" });
      const payload = loadLibrarySkillEditor(m[1]!, "library");
      if ("error" in payload) return json(res, payload.status, { error: payload.error });
      return json(res, 200, payload);
    }
    if (m && method === "PATCH") {
      if (!skillsLibraryEnabled()) return json(res, 404, { error: "skills library is not enabled" });
      const parsed = z.object({ enabled: z.boolean() }).safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "enabled must be true or false" });
      const result = setLibrarySkillReviewState(m[1]!, parsed.data.enabled ? "approved" : "disabled");
      if ("error" in result) return json(res, 404, { error: result.error });
      return json(res, 200, { skill: result });
    }
    if (m && (method === "PUT" || method === "DELETE")) {
      if (!skillsLibraryEnabled()) return json(res, 404, { error: "skills library is not enabled" });
      if (!computerOwner(auth) && !(identity.kind === "perspicax" && callerCan(auth, "skills.library"))) {
        return json(res, 403, identity.kind === "perspicax" ? permissionRefusal("skills.library") : { error: "forbidden: only this computer's owner or an admin can change the skills library", code: "skills_library_owner_only" });
      }
      const name = m[1]!;
      const plugin = pluginSkillSource(name);
      if (plugin) {
        return json(res, 409, { error: `this skill comes with the plugin ${plugin.name} (${plugin.marketplace}): uninstall the plugin to remove it`, code: "plugin_skill" });
      }
      if (method === "DELETE") {
        const removed = deleteLibrarySkill(name);
        if ("error" in removed) return json(res, removed.status, { error: removed.error });
        afterLibrarySkillRemoved(name);
        for (const entry of store.bots) {
          if (entry.assignedSkills?.includes(name)) store.patchBot(entry.id, { assignedSkills: entry.assignedSkills.filter((skill) => skill !== name) });
        }
        return json(res, 200, { ok: true });
      }
      const parsed = z.object({
        name: z.string().min(1).max(64),
        description: z.string().min(1).max(1024),
        instructions: z.string().max(256 * 1024),
      }).strict().safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "name, description and instructions are required" });
      const previous = readLibrarySkillFile(name);
      const text = composeSkillMd(previous, { name: parsed.data.name, description: parsed.data.description, body: parsed.data.instructions });
      const updated = updateLibrarySkill(name, { text, warnings: scanSkillText(text) });
      if ("error" in updated) return json(res, updated.status, { error: updated.error });
      afterLibrarySkillPersonSave(updated.skill.name, text, undefined, updated.renamedFrom);
      if (updated.renamedFrom) settleLibrarySkillRenames(moveAssignments);
      return json(res, 200, { skill: updated.skill });
    }

    m = path.match(/^\/api\/bots\/([\w-]+)\/skills-library$/);
    if (m && method === "PUT") {
      if (!skillsLibraryEnabled()) return json(res, 404, { error: "skills library is not enabled" });
      if (!store.bot(m[1])) return json(res, 404, { error: "no such bot" });
      const parsed = z.object({ skills: z.array(z.string().min(1).max(64)).max(200) }).safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "skills must be a list of skill names" });
      const index = readSkillLibraryIndex();
      const names = [...new Set(parsed.data.skills)];
      const unknown = names.filter((name) => !index[name]);
      if (unknown.length) return json(res, 422, { error: "not in the library: " + unknown.join(", ") });
      store.patchBot(m[1]!, { assignedSkills: names });
      return json(res, 200, { assignedSkills: names });
    }

    return PASS;
  };
}
