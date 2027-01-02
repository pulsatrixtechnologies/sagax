import en from "../../src/locales/en.json" with { type: "json" };
import frCatalog from "../../src/locales/fr.json" with { type: "json" };
import { createHash } from "node:crypto";
import type { Departments } from "./department-adapter.ts";
import { projectDepartments, revision, type DepartmentUndo } from "./department-plan.ts";
import { z } from "zod";
import { undoCollapsed } from "../../shared/section-tree.ts";
import { soulDiffLines } from "../../shared/line-diff.ts";
import { newId, type ModelSelection } from "../contracts.ts";
import { fitsOnOneLine, parseBotProfilePatch } from "../bots/bot-profile.ts";
import { profileSnapshot } from "../profiles/profile-revision.ts";
import type { WorkingFolderCheck } from "../people/working-folder.ts";
import { harnessCapabilityLines, type DriverCapabilities } from "../capabilities/harness-capabilities.ts";
import { redactSecretsInText } from "../redact.ts";
import type { BotRecord, OptionCardData } from "../store.ts";
import type { TeamSetupFields, TeamSetupOperation, TeamSetupRequest, TeamSetupResult } from "../../shared/team-setup.ts";

/** Department refusals the card says in the app's language. */
const DEPARTMENT_REFUSALS = ["approval.departments.changed", "approval.departments.nameTaken", "approval.departments.noUndo", "approval.departments.busy", "approval.departments.roomBusy", "approval.departments.full"] as const;
const heldCodeOf = (error?: string) => DEPARTMENT_REFUSALS.find(key => en[key] === error);
const section = (value?: string) => value?.trim() || "";
const teamName = z.string().trim().min(1).max(60).refine(fitsOnOneLine).refine((value) => redactSecretsInText(value) === value, "Team names cannot contain credentials");
const FIELD_LABELS: Record<string, string> = { name: "Name", title: "Title", description: "Description", section: "Section", cwd: "Working folder" };
// The variant rides ModelSelection, and a proposal that omits it removes it,
// so the review text says both states outright: set on the current
// selection, explicitly absent on the proposed one. Otherwise a bot with a
// configured variant shows a before value that hides the setting changing
// under it.
const modelSelectionText = (selection: ModelSelection) =>
  `${selection.auto ? "Auto, on " : ""}${selection.instanceId}/${selection.model}${selection.variant ? ` (variant ${selection.variant})` : " (no variant)"}${selection.effort ? ` (effort ${selection.effort})` : ""}`;
/** One setup may edit a whole team at once (a model switch, an added rule), but each new bot still needs a close review. */
const MAX_SETUP_BOTS = 40;
const MAX_NEW_BOTS = 8;
const backupText = (chain: TeamSetupFields["fallback"]) =>
  chain?.length ? chain.map(row => `${row.instanceId}/${row.model}`).join(", then ") : "none";
const outsideScope = (id: string) =>
  new TeamSetupError(`Bot ${id} is outside this Primary Bot's authorized team and peer scope`, 403);
const fieldsSchema = z.object({
  chiefOfStaff: z.boolean().optional(),
  name: z.string().optional(), title: z.string().optional(), description: z.string().optional(), soul: z.string().optional(),
  soulAppend: z.string().trim().min(1).optional(),
  cwd: z.string().optional(),
  section: z.string().trim().max(60).refine(fitsOnOneLine).refine((value) => redactSecretsInText(value) === value, "Team names cannot contain credentials").optional(),
  modelSelection: z.object({ instanceId: z.string().trim().min(1), model: z.string().trim().min(1), effort: z.string().optional(), variant: z.string().optional(), auto: z.boolean().optional() }).strict().optional(),
  fallback: z.array(z.object({
    instanceId: z.string().trim().regex(/^[\w.-]+$/),
    model: z.string().trim().min(1).max(500).refine(fitsOnOneLine),
  }).strict()).max(5).optional(),
}).strict();
const planSchema = z.object({
  reason: z.string().trim().min(1).max(500),
  newTeams: z.array(teamName).max(8).default([]),
  renameTeams: z.array(z.object({ from: teamName, to: teamName }).strict()).default([]),
  deleteEmptyTeams: z.array(teamName).default([]),
  sectionOrder: z.array(teamName).default([]),
  undoDepartments: z.boolean().optional(),
  operations: z.array(z.discriminatedUnion("action", [
    z.object({ action: z.literal("create"), key: z.string().trim().min(1).max(80), fields: fieldsSchema }).strict(),
    z.object({ action: z.literal("update"), botId: z.string().min(1).max(128), fields: fieldsSchema }).strict(),
  ])).max(MAX_SETUP_BOTS, `Review at most ${MAX_SETUP_BOTS} bots in one setup`).default([]),
}).strict();

/** The keys the object at `path` takes. Undefined below the levels a call spells out. */
function takenKeys(path: readonly PropertyKey[]): string | undefined {
  const last = path.at(-1);
  if (last === "fields") return Object.keys(fieldsSchema.shape).join(", ");
  if (last === "modelSelection") return "instanceId, model, effort, variant, auto";
  if (path.length === 2 && path[0] === "operations") return "action, key (create) or botId (update), fields";
  return path.length ? undefined : Object.keys(planSchema.shape).join(", ");
}

/** The first problem, with where it is. A wrong or missing value also names what that object takes. */
function planProblem(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "Invalid team setup";
  const where = issue.path.length ? `${issue.path.map(String).join(".")}: ` : "";
  const keys = issue.code === "unrecognized_keys" ? takenKeys(issue.path)
    : issue.code === "invalid_union" || issue.code === "invalid_type" ? takenKeys(issue.path) ?? takenKeys(issue.path.slice(0, -1)) : undefined;
  return `${where}${issue.message}${keys ? `. It takes ${keys}.` : ""}`;
}

/** A plan a bot that is not a Primary Bot may ask for: one new bot in its own
 * team, and nothing else. */
function creatorPlan(bot: BotRecord, request: Pick<TeamSetupRequest, "operations" | "newTeams" | "deletion" | "suggestion" | "pluginImport">): boolean {
  if (request.deletion || request.pluginImport || request.suggestion || request.newTeams.length || request.operations.length !== 1) return false;
  const [operation] = request.operations;
  return operation.action === "create" && operation.fields.chiefOfStaff === undefined &&
    section(operation.fields.section) === section(bot.section);
}

/** 2026-10-26 (the person's own environment: "tout ce qui s'y passe est à
 * elle"): whether a prepared team setup, create_bot or bot deletion applies
 * without a card, and why. Full access applies it as it always has. Approve
 * for me applies it when the person drives this turn themselves (not a
 * routine, a webhook, another bot or a guest) and every bot it changes or
 * deletes is theirs. A suggestion, a bot of someone else, and a new team on
 * an organization server (a structure the organization shares) keep the
 * card; so does every other level. */
export function teamSetupDirectApply(input: {
  request: Pick<TeamSetupRequest, "operations" | "newTeams" | "deletion" | "suggestion" | "pluginImport">;
  fullAccess: boolean;
  /** a guest-driven or mail-confined turn, or a conversation no longer the bot's */
  blocked: boolean;
  mode: string;
  /** the bot's own person sent this turn's message */
  ownerTurn: boolean;
  orgServer: boolean;
  /** the requesting bot's person, normalized; empty when nobody owns it */
  requesterOwner: string;
  /** a target bot's person, normalized; null when the bot is gone */
  ownerOf(botId: string): string | null;
}): "full-access" | "owner-auto" | null {
  if (input.request.suggestion) return null;
  if (input.fullAccess) return "full-access";
  if (input.blocked || input.mode !== "auto" || !input.ownerTurn) return null;
  // an imported plugin is a new team too (#2669)
  if (input.orgServer && (input.request.newTeams.length || input.request.pluginImport || !input.requesterOwner)) return null;
  const targets = [
    ...input.request.operations.filter((operation) => operation.action === "update").map((operation) => operation.botId),
    ...(input.request.deletion ? [input.request.deletion.botId] : []),
  ];
  return targets.every((id) => input.ownerOf(id) === input.requesterOwner) ? "owner-auto" : null;
}

export class TeamSetupError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

/**
 * The revision a team-setup card pins to. Without `fields` it hashes the
 * bot's whole state — any drift cancels — which the destructive deletion
 * path keeps on purpose. With `fields` (setup plans) it pins exactly the
 * before-values the card displayed for the fields the plan touches;
 * authority, team scope, peer scope, visibility, busyness, destination, and
 * name collisions are re-checked fresh at confirm time, so drift on
 * untouched fields no longer cancels a plan that never claimed to touch
 * them. Every update card renders a section line, so section stays pinned
 * even when the plan only carries it through unchanged.
 */
export function teamSetupRevision(bot: BotRecord, fields?: TeamSetupFields): string {
  if (fields === undefined) {
    return createHash("sha256").update(JSON.stringify({
      ...profileSnapshot(bot), section: section(bot.section), modelSelection: bot.modelSelection,
      fallback: bot.fallback ?? [], hidden: Boolean(bot.hidden), chiefOfStaff: Boolean(bot.chiefOfStaff), peers: bot.peers,
      managedSections: bot.managedSections,
      approvalMode: bot.approvalMode, autoApprove: bot.autoApprove, approvalGrant: bot.approvalGrant,
      receipt: bot.lastTeamSetupReceipt?.requestId,
    })).digest("hex");
  }
  const snapshot = profileSnapshot(bot);
  const scope: Record<string, unknown> = {};
  if (fields.name !== undefined) scope.name = snapshot.name;
  if (fields.title !== undefined) scope.title = snapshot.title;
  if (fields.description !== undefined) scope.description = snapshot.description;
  if (fields.soul !== undefined) scope.soul = snapshot.soul;
  if (fields.section !== undefined) scope.section = section(bot.section);
  if (fields.fallback !== undefined) scope.fallback = bot.fallback ?? [];
  if (fields.modelSelection !== undefined) scope.modelSelection = bot.modelSelection;
  if (fields.chiefOfStaff !== undefined) scope.chiefOfStaff = Boolean(bot.chiefOfStaff);
  return createHash("sha256").update(JSON.stringify(scope)).digest("hex");
}

interface SetupStore {
  bots: BotRecord[];
  /** One key per person (Store.botOwnerKey): one Primary Bot each. */
  botOwnerKey?(bot: BotRecord): string;
  bot(id: string): BotRecord | null | undefined;
  messagesFor(threadId: string): Array<{ id: string; card?: OptionCardData }>;
  appendMessage(threadId: string, message: { role: "bot"; kind: "options"; card: OptionCardData; from?: { botId: string; name: string; color: string } }): { id: string };
  patchMessage(threadId: string, messageId: string, patch: { card: OptionCardData }): unknown;
  applyTeamSetup(request: TeamSetupRequest, undo?: DepartmentUndo): TeamSetupResult;
}

interface Options {
  departments?: Departments;
  french?(chief: BotRecord): boolean;
  store: SetupStore;
  /** #2045: teams of this owner only (display names). Another person's
   * same name must not block or authorize a proposal. */
  teams(ownerKey: string): string[];
  canAccessTeam(from: BotRecord, target?: string, targetSectionId?: string): boolean;
  /** 2026-10-20: a Primary Bot covers every bot of its person whatever the
   * team (peer-roster.ts primaryCovers); their teams are in its scope too. */
  covers?(from: BotRecord, target: BotRecord): boolean;
  /** Organization server: a Primary Bot sets up only its own person's bots. */
  sameOwner?(from: BotRecord, target: BotRecord): boolean;
  canPersist(botId: string, threadId: string): { ok: true } | { ok: false; status: number; error: string };
  validateModel(selection: ModelSelection, current?: BotRecord): string | null;
  liveTurn?(threadId: string): string | undefined;
  targetBusy(botId: string, sourceThreadId?: string): boolean;
  /** The caller resolves the effective mode of this exact conversation and
   * whether this prepared request applies without a card (Full access; or
   * 2026-10-26, Approve for me on the person's own turn when every bot it
   * touches is theirs). A suggestion never reaches it. */
  autoApply?(botId: string, threadId: string, request: TeamSetupRequest): boolean;
  /** #2091 (decided 2026-11-05): the Always allow the person kept for this kind
   * of team setup (index.ts keptCardRule); kept, the request applies at once. */
  keptRule?(botId: string, threadId: string, candidate: { tool: string; scope: Record<string, string>; description: string }): { id: string; behavior: "allow" | "ask" | "deny"; description: string } | undefined;
  /** Per-driver capability resolver for engine-switch warnings on the card. */
  driverCapabilities?(instanceId: string): DriverCapabilities | undefined;
  validateChange?(before: BotRecord, fields: TeamSetupFields): void;
  /** The one check of a working folder (server/people/working-folder.ts): the
   * new bot belongs to the requesting bot's person. Asked at proposal, when a
   * setup applies directly and when its card is confirmed (`confirmed`). */
  checkFolder(requestingBotId: string, folder: unknown, source: { threadId: string; confirmed?: boolean }): WorkingFolderCheck;
  maxBots: number;
  /** 2026-10-17 (server/bots/bot-creation.ts): a bot that is not a Primary Bot
   * may still ask for exactly one new bot in its own team (create_bot);
   * the route already applied the creator rules. Absent: Primary Bots only. */
  mayCreateBots?(bot: BotRecord): boolean;
  ownsThread(botId: string, threadId: string): boolean;
  deleteBot(botId: string, revalidate: () => void, request: TeamSetupRequest): Promise<void>;
  /** #2669: import the plugin as a new team for the requesting bot's owner. */
  importPlugin?(request: TeamSetupRequest): Promise<TeamSetupResult>;
}

type RequestFrom = { botId: string; name: string; color: string };

/** #2091: what Always allow keeps on a team-setup card: this kind of
 * change (set up, suggested specialist, deletion) for this bot. */
export function teamSetupRuleCandidate(request: Pick<TeamSetupRequest, "deletion" | "suggestion" | "pluginImport">): { tool: string; scope: Record<string, string>; description: string } {
  if (request.pluginImport) return { tool: "sagax:team_setup", scope: { action: "import_plugin" }, description: "Import plugins as teams" };
  if (request.deletion) return { tool: "sagax:delete_bot", scope: { action: "delete" }, description: "Delete bots of the team" };
  if (request.suggestion) return { tool: "sagax:team_setup", scope: { action: "suggest" }, description: "Add the specialists it suggests" };
  return { tool: "sagax:team_setup", scope: { action: "setup" }, description: "Set up and change the team" };
}
type SetupArgs = { botId: string; threadId: string; plan: unknown; from?: RequestFrom; suggestion?: boolean };
type DeletionArgs = { botId: string; threadId: string; targetBotId: string; reason: string; from?: RequestFrom };
type PluginImportArgs = { botId: string; threadId: string; reason: string; plugin: NonNullable<TeamSetupRequest["pluginImport"]>; from?: RequestFrom };
/** Server-only invocation lease. Never saved on a request or approval card. */
type SubmitAuthority = { canCommit?: () => boolean };

export class TeamSetupRequestService {
  private readonly resolving = new Set<string>();
  private readonly options: Options;
  constructor(options: Options) { this.options = options; }

  private chief(botId: string): BotRecord {
    const chief = this.options.store.bot(botId);
    if (!chief || chief.hidden || !chief.chiefOfStaff) throw new TeamSetupError("Only an active Primary Bot can propose team setup", 403);
    return chief;
  }

  /** The bot asking: a Primary Bot for any plan, else a bot that may create
   * bots for a plan that only creates one bot in its own team, nothing
   * more (no new team, no Primary Bot role, no suggestion, no deletion).
   * `shape: "any"` is the early check before the plan is built; validate
   * judges the built plan. */
  private requester(botId: string, request: Pick<TeamSetupRequest, "operations" | "newTeams" | "deletion" | "suggestion" | "pluginImport"> | "any"): BotRecord {
    const bot = this.options.store.bot(botId);
    if (bot && !bot.hidden && bot.chiefOfStaff) return bot;
    if (bot && !bot.hidden && this.options.mayCreateBots?.(bot) && (request === "any" || creatorPlan(bot, request))) return bot;
    throw new TeamSetupError("Only an active Primary Bot can propose team setup", 403);
  }

  /**
   * The Primary Bot's own pinned state: the fields this plan's operations display
   * about the Primary Bot, or the whole state for deletions. A plan that never
   * touches the Primary Bot pins nothing of the Primary Bot's — its authority is
   * re-checked fresh at confirm time either way.
   */
  private requesterScope(request: TeamSetupRequest): TeamSetupFields | undefined {
    if (request.deletion || request.pluginImport) return undefined;
    const scope: TeamSetupFields = {};
    for (const operation of request.operations) if (operation.botId === request.botId) Object.assign(scope, operation.fields);
    return scope;
  }

  /** A target this Primary Bot may name or validate: visible, not archived, in an authorized team, the same
   * person, and a selected peer when peers are restricted. The Primary Bot itself stays in scope. */
  private targetInScope(chief: BotRecord, target: BotRecord | null | undefined): target is BotRecord {
    if (!target || target.hidden || target.temporary?.archived) return false;
    if (!(this.options.canAccessTeam(chief, target.section, target.sectionId) || Boolean(this.options.covers?.(chief, target)))) return false;
    if (this.options.sameOwner && !this.options.sameOwner(chief, target)) return false;
    if (target.id !== chief.id && Array.isArray(chief.peers) && !chief.peers.includes(target.id)) return false;
    return true;
  }

  /** `refused`: when given, a model or effort the server refuses is noted there under `refused.who` instead of
   * thrown, so a plan's answer lists every one of them together. */
  private fields(source: { botId: string; threadId: string; confirmed?: boolean }, input: z.infer<typeof fieldsSchema>, current?: BotRecord, refused?: { who: string; lines: string[] }): TeamSetupFields {
    const { section: targetSection, modelSelection, fallback, chiefOfStaff, cwd: rawCwd, soulAppend: _soulAppend, ...profile } = input;
    const safe = Object.fromEntries(Object.entries(profile).map(([key, value]) => [key, redactSecretsInText(value!)]));
    const parsed = parseBotProfilePatch(safe, true);
    if (!parsed.ok) throw new TeamSetupError(parsed.error);
    const result: TeamSetupFields = { ...parsed.patch };
    if (targetSection !== undefined) result.section = targetSection;
    if (chiefOfStaff !== undefined) result.chiefOfStaff = chiefOfStaff;
    if (rawCwd !== undefined) {
      // Create-only, and the exact check the profile path runs: absolute,
      // exists, is a folder its person may name. An existing bot's folder keeps going through
      // propose_profile, which re-checks the folder at confirm time.
      if (current) throw new TeamSetupError("A working folder can only be chosen when creating a bot; propose_profile changes it later");
      const checked = this.options.checkFolder(source.botId, rawCwd, { threadId: source.threadId, ...(source.confirmed ? { confirmed: true } : {}) });
      if (!checked.ok) throw new TeamSetupError(checked.error, checked.status);
      result.cwd = checked.cwd ?? "";
    }
    if (fallback !== undefined) {
      if (!current) throw new TeamSetupError("Only existing bots can have backups set in a plan");
      const engines = new Set<string>();
      for (const backup of fallback) {
        if (engines.has(backup.instanceId)) throw new TeamSetupError(`@${current.name}: duplicate backup engine ${backup.instanceId}`);
        engines.add(backup.instanceId);
        const error = this.options.validateModel(backup, current);
        if (error && refused) refused.lines.push(`${refused.who}: ${error}`);
        else if (error) throw new TeamSetupError(error);
      }
      result.fallback = fallback;
    }
    if (modelSelection) {
      // Auto: only true is stored (shared/wire.ts ModelSelection.auto).
      const { auto, ...pinned } = modelSelection as ModelSelection & { auto?: boolean };
      const selection: ModelSelection = auto === true ? { ...pinned, auto: true } : pinned;
      const error = this.options.validateModel(selection, current);
      if (error && !refused) throw new TeamSetupError(error);
      if (error) refused!.lines.push(`${refused!.who}: ${error}`);
      else result.modelSelection = selection;
    }
    return result;
  }

  departmentCatalog(botId: string) {
    return this.options.departments?.read(this.chief(botId)).rows.map(row => ({ name: row.name, empty: !row.items.length }));
  }

  private departmentChange(chief: BotRecord, request: TeamSetupRequest, prepare = false) {
    const adapter = this.options.departments;
    const plan = request.departments;
    const fail = (message: string): never => { throw new TeamSetupError(message, 409); };
    if (!adapter || !plan || !chief.chiefOfStaff) throw new TeamSetupError("Only a Primary Bot can organize departments", 403);
    const owner = this.options.store.botOwnerKey?.(chief) ?? chief.ownerUserId ?? "";
    const before = adapter.read(chief);
    const current = revision(before);
    const saved = chief.lastTeamSetupReceipt?.undo;
    // Released cards and receipts hashed the same folders without team ids.
    const legacyRevision = () => revision({ ...before, rows: before.rows.map(({ teamId: _team, ...row }) => row) });
    const suffix = ":" + owner + ":" + (chief.lastTeamSetupReceipt?.requestId ?? "");
    const marked = "v2:" + current + suffix;
    if (prepare) plan.revision = marked;
    if (plan.revision !== marked && plan.revision !== current + suffix && plan.revision !== legacyRevision() + suffix) fail(en["approval.departments.changed"]);
    if (plan.undoDepartments) {
      const unchanged = saved?.revision === "v2:" + current || saved?.revision === current ||
        (!saved?.before.rows.some(row => row.teamId) && saved?.revision === legacyRevision());
      if (!saved || saved.owner !== owner || !unchanged) throw new TeamSetupError(en["approval.departments.noUndo"], 409);
      plan.renameTeams = saved.renames.map(({ from, to }) => ({ from: to, to: from }));
      plan.sectionOrder = saved.before.rows.map(row => row.name);
      const kept = new Set(before.rows.map(row => saved.renames.find(({ to }) => to === row.name)?.from ?? row.name));
      plan.restoreTeams = plan.sectionOrder.filter(name => !kept.has(name));
      const collapsed = before.collapsed && undoCollapsed(before.collapsed, saved.before.collapsed, plan);
      return { before, next: { ...saved.before, collapsed }, adapter, owner };
    }
    return { before, next: projectDepartments(before, plan, fail), adapter, owner };
  }

  private turnHash(threadId: string) {
    const turn = this.options.liveTurn?.(threadId);
    return turn && createHash("sha256").update(turn).digest("hex");
  }

  private validate(request: TeamSetupRequest, confirming: boolean, immediate = false, byRule = false): void {
    const chief = this.requester(request.botId, request);
    if (!this.options.ownsThread(request.botId, request.threadId)) throw new TeamSetupError("The requesting conversation no longer exists", 409);
    // #2669: a kept Always allow rule is its own authority, at any approval level.
    if (immediate && (request.suggestion || (!byRule && !this.options.autoApply?.(request.botId, request.threadId, request)))) throw new TeamSetupError("This conversation's approval level no longer applies this setup directly", 409);
    if (confirming && !immediate && !this.options.store.messagesFor(request.threadId).some((message) => message.card?.requestId === request.requestId && !message.card.answered && !message.card.dismissed)) throw new TeamSetupError("This setup card is no longer pending", 409);
    if (confirming && teamSetupRevision(chief, this.requesterScope(request)) !== request.requesterRevision) throw new TeamSetupError("The Primary Bot's settings changed. This setup was cancelled; review a new proposal.", 409);
    // #2669: an import adds new bots only; the importer checks the plugin,
    // the owner's right to create bots and the models when it runs.
    if (request.pluginImport) return;
    // #2045: "exists" means this Primary Bot's person already has that team.
    // Another person's same display name must not block the proposal.
    const ownerOf = (bot: BotRecord) => this.options.store.botOwnerKey?.(bot) ?? (bot.ownerUserId?.trim().toLowerCase() || "");
    if (request.departments) this.departmentChange(chief, request);
    const existingTeams = new Set(this.options.teams(ownerOf(chief)).map(section));
    if (new Set([...(chief.managedSections ?? []), ...request.newTeams]).size > 100) throw new TeamSetupError("A Primary Bot may coordinate at most 100 additional teams", 409);
    for (const name of request.newTeams) if (existingTeams.has(name)) throw new TeamSetupError(`Team ${JSON.stringify(name)} now exists. Review a new proposal.`, 409);
    const covered = (bot: BotRecord) => this.options.canAccessTeam(chief, bot.section, bot.sectionId) || Boolean(this.options.covers?.(chief, bot));
    const coveredTeams = new Set(this.options.store.bots.filter((bot) => !bot.hidden && this.options.covers?.(chief, bot)).map((bot) => section(bot.section)));
    const allowed = (name?: string) => request.newTeams.includes(section(name)) || this.options.canAccessTeam(chief, name) || coveredTeams.has(section(name));
    const targets = new Set<string>();
    const refusedModels: string[] = [];
    const projected = this.options.store.bots.map((bot) => ({ id: bot.id, name: bot.name, section: section(bot.section), chiefOfStaff: bot.chiefOfStaff, hidden: bot.hidden, owner: ownerOf(bot) }));
    for (const operation of request.operations) {
      if (targets.has(operation.botId)) throw new TeamSetupError("A bot appears twice in the prepared setup");
      targets.add(operation.botId);
      const target = this.options.store.bot(operation.botId);
      if (operation.action === "create") {
        if (target) throw new TeamSetupError("A proposed bot already exists. Review a new proposal.", 409);
        if (!operation.fields.name?.trim() || !operation.fields.title?.trim() || !operation.fields.soul?.trim() || !operation.fields.modelSelection) throw new TeamSetupError("Each new bot needs a name, title, soul instructions, and exact model selection");
      } else {
        if (!this.targetInScope(chief, target)) throw outsideScope(operation.botId);
        if (teamSetupRevision(target, operation.fields) !== operation.expectedRevision) throw new TeamSetupError(`@${target.name} changed. This setup was cancelled; review a new proposal.`, 409);
        const sourceThreadId = immediate && target.id === chief.id ? request.threadId : undefined;
        if (this.options.targetBusy(target.id, sourceThreadId) && (confirming || target.id !== chief.id)) throw new TeamSetupError(`Stop @${target.name}'s work before changing its setup`, 409);
      }
      // The checks above passed, so the bot is this Primary Bot's to name.
      const fields = this.fields({ botId: request.botId, threadId: request.threadId, confirmed: confirming && !immediate }, operation.fields, target ?? undefined, { who: target ? `@${target.name}` : `New bot ${JSON.stringify(operation.fields.name?.trim() ?? "")}`, lines: refusedModels });
      if (confirming && target) this.options.validateChange?.(target, fields);
      const destination = fields.section ?? target?.section ?? chief.section;
      if (!allowed(destination)) throw new TeamSetupError("The destination team is outside this Primary Bot's authorized scope", 403);
      if (!request.newTeams.includes(section(destination)) && !existingTeams.has(section(destination))) throw new TeamSetupError("The destination team no longer exists", 409);
      const next = { id: operation.botId, name: fields.name ?? target!.name, section: section(destination), chiefOfStaff: fields.chiefOfStaff ?? target?.chiefOfStaff, hidden: false, owner: target ? ownerOf(target) : ownerOf(chief) };
      const at = projected.findIndex((bot) => bot.id === operation.botId);
      if (at < 0) projected.push(next); else projected[at] = next;
    }
    // On one line: at confirm time this is the card's held note.
    if (refusedModels.length) throw new TeamSetupError(refusedModels.join("; "));
    if (this.options.store.bots.length + request.operations.filter((op) => op.action === "create").length > this.options.maxBots) throw new TeamSetupError("This setup exceeds the workspace bot limit", 409);
    for (const name of request.newTeams) if (!request.operations.some((op) => section(op.fields.section) === name)) throw new TeamSetupError(`New team ${JSON.stringify(name)} needs a specialist in this setup`);
    for (const operation of request.operations) {
      const candidate = projected.find((bot) => bot.id === operation.botId)!;
      // #2045: bot names are unique per (owner, team), not per display name alone.
      if (projected.some((bot) => bot.id !== candidate.id && !bot.hidden && bot.owner === candidate.owner && bot.section === candidate.section && bot.name.trim().toLowerCase() === candidate.name.trim().toLowerCase())) throw new TeamSetupError(`@${candidate.name} already exists in that team`, 409);
      // One Primary Bot per person (a solo server has one person): a plan
      // that appoints another must also step the current one down.
      if (candidate.chiefOfStaff && projected.some((bot) => bot.id !== candidate.id && bot.chiefOfStaff && bot.owner === candidate.owner)) throw new TeamSetupError("A person has one Primary Bot. Include the current Primary Bot's step-down in this plan.", 409);
    }
    if (request.deletion) {
      const target = this.options.store.bot(request.deletion.botId);
      if (!target || target.hidden || target.temporary?.archived || target.id === chief.id || !covered(target) || (this.options.sameOwner && !this.options.sameOwner(chief, target)) || (Array.isArray(chief.peers) && !chief.peers.includes(target.id))) throw new TeamSetupError("This deletion target is no longer an authorized teammate", 403);
      if (teamSetupRevision(target) !== request.deletion.expectedRevision || this.options.targetBusy(target.id)) throw new TeamSetupError("The deletion target changed or is working. Review a new deletion proposal.", 409);
    }
  }

  private prepare(args: SetupArgs) {
    const parsed = planSchema.safeParse(args.plan);
    if (!parsed.success) throw new TeamSetupError(planProblem(parsed.error));
    const chief = this.requester(args.botId, "any");
    const combined = new Map<string, typeof parsed.data.operations[number]>();
    for (const operation of parsed.data.operations) {
      const key = operation.action === "create" ? `create:${operation.key}` : `update:${operation.botId}`;
      const previous = combined.get(key);
      if (operation.fields.soul !== undefined && operation.fields.soulAppend !== undefined) throw new TeamSetupError("Use either soul or soulAppend for a bot, not both");
      // Repeated added rules for one bot all land, in order; any other repeated field keeps its last value.
      const soulAppend = [previous?.fields.soulAppend, operation.fields.soulAppend].filter(Boolean).join("\n\n") || undefined;
      combined.set(key, { ...operation, fields: { ...previous?.fields, ...operation.fields, soulAppend } });
    }
    const entries = [...combined.values()];
    if (entries.filter((operation) => operation.action === "create").length > MAX_NEW_BOTS) {
      throw new TeamSetupError(`Review at most ${MAX_NEW_BOTS} new bots in one setup`);
    }
    // Every model or effort the server refuses, each with its bot: one answer lists them all, and nothing is written.
    const refusedModels: string[] = [];
    const operations: TeamSetupOperation[] = entries.map((operation) => {
      const target = operation.action === "update" ? this.options.store.bot(operation.botId) : undefined;
      const { soulAppend, ...requested } = operation.fields;
      // Scope before the name or the record: a bot this Primary Bot may not change is labeled by the id the plan gave.
      const named = this.targetInScope(chief, target) ? target : undefined;
      if (operation.action === "update" && requested.fallback !== undefined && !named) throw outsideScope(operation.botId);
      const who = operation.action === "create" ? `New bot ${JSON.stringify(requested.name?.trim() || operation.key)}` : named ? `@${named.name}` : `Bot ${operation.botId}`;
      if (soulAppend !== undefined) {
        if (operation.action === "create") throw new TeamSetupError("soulAppend only adds to an existing bot's instructions; give a new bot its full soul");
        if (requested.soul !== undefined) throw new TeamSetupError("Use either soul or soulAppend for a bot, not both");
        if (named) {
          // Re-saving runs the whole text through redaction; never let an added rule rewrite what the bot already had.
          // Check the joined text: an added rule can complete a pattern that starts in the existing instructions.
          const kept = (named.soul ?? "").trimEnd();
          const joined = kept ? `${kept}\n\n${soulAppend}` : soulAppend;
          if (!redactSecretsInText(joined).startsWith(kept)) throw new TeamSetupError(`@${named.name}'s instructions hold credential-like text; change them with a full soul instead`);
          requested.soul = joined;
        }
      }
      const fields = this.fields(args, { ...requested, section: requested.section ?? named?.section ?? chief.section ?? "" }, named, { who, lines: refusedModels });
      // A Primary Bot on Auto creates its specialists on Auto (the card
      // reads "Auto, on <engine/model>"); the model it named stays the base.
      if (operation.action === "create" && chief.modelSelection.auto === true && fields.modelSelection) {
        fields.modelSelection = { ...fields.modelSelection, auto: true };
      }
      return { action: operation.action, botId: operation.action === "create" ? newId() : operation.botId,
        ...(operation.action === "create" ? { threadId: newId() } : {}),
        fields,
        ...(named ? { expectedRevision: teamSetupRevision(named, fields) } : {}),
      };
    });
    if (refusedModels.length) throw new TeamSetupError(refusedModels.join("\n"));
    const requesterScope: TeamSetupFields = {};
    for (const operation of operations) if (operation.botId === chief.id) Object.assign(requesterScope, operation.fields);
    const request: TeamSetupRequest = { version: 1, requestId: newId(), botId: args.botId, threadId: args.threadId,
      reason: redactSecretsInText(parsed.data.reason), createdAt: Date.now(), requesterRevision: teamSetupRevision(chief, requesterScope),
      newTeams: [...new Set(parsed.data.newTeams)], operations, ...(args.suggestion ? { suggestion: true as const } : {}) };
    const { renameTeams, deleteEmptyTeams, sectionOrder, undoDepartments } = parsed.data;
    const edits = renameTeams.length + deleteEmptyTeams.length + sectionOrder.length;
    if (edits || undoDepartments) {
      if (operations.length || request.newTeams.length || args.suggestion || (undoDepartments && edits)) {
        throw new TeamSetupError("Submit department changes together, separate from bot setup or undo");
      }
      request.proposingTurnHash = this.turnHash(args.threadId);
      request.departments = { renameTeams, deleteEmptyTeams, sectionOrder, undoDepartments, revision: "" };
      this.departmentChange(chief, request, true);
    } else if (!operations.length) throw new TeamSetupError("Include at least one operation or department change");
    this.validate(request, false);
    return request;
  }

  private prepareDeletion(args: DeletionArgs) {
    const chief = this.chief(args.botId);
    const target = this.options.store.bot(args.targetBotId);
    if (!target) throw new TeamSetupError("That bot no longer exists", 404);
    if (!args.reason.trim() || args.reason.length > 500) throw new TeamSetupError("A deletion reason of at most 500 characters is required");
    const request: TeamSetupRequest = { version: 1, requestId: newId(), botId: args.botId, threadId: args.threadId,
      reason: redactSecretsInText(args.reason), createdAt: Date.now(), requesterRevision: teamSetupRevision(chief), newTeams: [], operations: [],
      deletion: { botId: target.id, name: target.name, expectedRevision: teamSetupRevision(target) } };
    this.validate(request, false);
    return request;
  }

  private preparePluginImport(args: PluginImportArgs) {
    const chief = this.requester(args.botId, "any");
    if (!chief.chiefOfStaff) throw new TeamSetupError("Only an active Primary Bot can import a plugin as a team", 403);
    if (!this.options.importPlugin) throw new TeamSetupError("This server cannot import plugins as teams", 404);
    const reason = args.reason.trim() || `Import ${args.plugin.plugin} as a team`;
    if (reason.length > 500) throw new TeamSetupError("A reason of at most 500 characters is required");
    if (this.options.store.bots.length + args.plugin.bots.length > this.options.maxBots) throw new TeamSetupError("This import exceeds the workspace bot limit", 409);
    const request: TeamSetupRequest = { version: 1, requestId: newId(), botId: args.botId, threadId: args.threadId,
      reason: redactSecretsInText(reason), createdAt: Date.now(), requesterRevision: teamSetupRevision(chief), newTeams: [], operations: [],
      pluginImport: args.plugin };
    this.validate(request, false);
    return request;
  }

  /** #2669 import_plugin_team: the same card, kept rule and direct apply as
   * the other team tools. */
  async submitPluginImport(args: PluginImportArgs & SubmitAuthority) {
    const request = this.preparePluginImport(args);
    if (this.options.autoApply?.(args.botId, args.threadId, request)) return this.applyImmediately(request, args.from, args.canCommit);
    const kept = this.options.keptRule?.(args.botId, args.threadId, teamSetupRuleCandidate(request));
    if (kept?.behavior === "allow") return this.applyImmediately(request, args.from, args.canCommit, kept);
    return { ...this.card(request, args.from), applied: false, state: "pending" as const };
  }

  propose(args: SetupArgs) { return this.card(this.prepare(args), args.from); }
  proposeDeletion(args: DeletionArgs) { return this.card(this.prepareDeletion(args), args.from); }

  async submit(args: SetupArgs & SubmitAuthority) {
    const request = this.prepare(args);
    if (!request.suggestion && this.options.autoApply?.(args.botId, args.threadId, request)) return this.applyImmediately(request, args.from, args.canCommit);
    const kept = !request.suggestion ? this.options.keptRule?.(args.botId, args.threadId, teamSetupRuleCandidate(request)) : undefined;
    if (kept?.behavior === "allow") return this.applyImmediately(request, args.from, args.canCommit, kept);
    return { ...this.card(request, args.from), applied: false, state: "pending" as const };
  }

  /** A specialist the Chief suggests on its own. Nobody asked for it, so it
   * always waits on the card, even at Full Access. One suggestion is open
   * per conversation, and after a "Not now" the conversation gets no more. */
  suggest(args: SetupArgs) {
    for (const message of this.options.store.messagesFor(args.threadId)) {
      const card = message.card;
      if (!card?.teamSetupRequest?.suggestion || card.teamSetupRequest.threadId !== args.threadId) continue;
      if (card.answered === "deny" || card.teamSetupRequest.result?.state === "denied") {
        throw new TeamSetupError("The user said not now to a suggested specialist in this conversation. Do not suggest another here unless they ask for one.", 409);
      }
      if (!card.answered && !card.dismissed && !card.expired) {
        throw new TeamSetupError("A suggested specialist is already waiting for the user's answer in this conversation. Wait for it.", 409);
      }
    }
    return { ...this.propose({ ...args, suggestion: true }), applied: false, state: "pending" as const };
  }

  async submitDeletion(args: DeletionArgs & SubmitAuthority) {
    const request = this.prepareDeletion(args);
    if (this.options.autoApply?.(args.botId, args.threadId, request)) return this.applyImmediately(request, args.from, args.canCommit);
    const kept = this.options.keptRule?.(args.botId, args.threadId, teamSetupRuleCandidate(request));
    if (kept?.behavior === "allow") return this.applyImmediately(request, args.from, args.canCommit, kept);
    return { ...this.card(request, args.from), applied: false, state: "pending" as const };
  }

  private cardData(request: TeamSetupRequest, immediate = false): OptionCardData {
    const permission = this.options.canPersist(request.botId, request.threadId);
    if (!permission.ok) throw new TeamSetupError(permission.error, permission.status);
    const chief = this.requester(request.botId, request);
    const fr = request.departments && this.options.french?.(chief);
    const words = fr ? frCatalog : en;
    const quoted = (name: string) => fr ? `«\u00a0${name}\u00a0»` : JSON.stringify(name);
    const lines = [fr ? request.reason : `Why: ${request.reason}`];
    if (request.departments) {
      const { renameTeams, deleteEmptyTeams, sectionOrder, undoDepartments, restoreTeams = [] } = request.departments;
      // ProposalBody separates its summary from expandable details at a blank line.
      lines.push("");
      if (undoDepartments) lines.push(words["approval.departments.undoSummary"]);
      for (const { from, to } of renameTeams) {
        lines.push(`${words["approval.departments.rename"]} ${quoted(from)} → ${quoted(to)}`);
        if ((!undoDepartments || chief.lastTeamSetupReceipt?.undo?.before.rows.some(row => row.name === to && row.teamId))
          && this.options.departments?.hasOtherMembers?.(chief, from)) lines.push(words["approval.departments.members"]);
      }
      for (const name of restoreTeams) lines.push(`${words["approval.departments.recreate"]} ${quoted(name)}`);
      for (const name of deleteEmptyTeams) lines.push(`${words["approval.departments.remove"]} ${quoted(name)}`);
      if (sectionOrder.length) lines.push(`${words["approval.departments.order"]} ${sectionOrder.map(quoted).join(" → ")}`);
    }
    if (request.suggestion) lines.push(`@${chief.name} is suggesting this. You did not ask for it.`);
    if (request.pluginImport) {
      const imported = request.pluginImport;
      lines.push(`Import the plugin ${imported.plugin} (${imported.marketplace}) as the new team ${JSON.stringify(imported.team)}.`);
      for (const bot of imported.bots) {
        lines.push(`\nCreate @${bot.name} (new bot)`, `Model: ${bot.model ?? "the team's default model"}`);
        if (bot.tools?.length) lines.push(`Tools: ${bot.tools.join(", ")}`);
      }
      for (const note of imported.skipped ?? []) lines.push(`Note: ${note}`);
      lines.push("\nNew bots stay owner-owned after creation: connected apps off, approvals at Ask, a private workspace by default.");
    }
    if (request.deletion) lines.push(`Delete @${request.deletion.name} (${request.deletion.botId}).`, "Permanently removes this bot, all its conversations, memory, instructions, skills, and any computer owned only by it. Generated project files and shared team computers remain. Active work or an unavailable provider can block deletion safely.");
    if (request.newTeams.length) {
      lines.push(`Create teams: ${request.newTeams.map((name) => JSON.stringify(name)).join(", ")}.`);
      if (!request.operations.some(op => op.botId === chief.id && op.fields.chiefOfStaff === false)) {
        lines.push(`Authorize @${chief.name} to coordinate and propose setup changes in these new teams.`);
      }
    }
    for (const operation of request.operations) {
      const current = this.options.store.bot(operation.botId);
      lines.push(`\n${operation.action === "create" ? "Create" : "Update"} @${operation.fields.name ?? current?.name} (${operation.action === "create" ? "new bot" : operation.botId})`);
      for (const [key, value] of Object.entries(operation.fields)) {
        if (key === "chiefOfStaff") {
          lines.push(`Primary Bot: ${current?.chiefOfStaff ? "Yes" : "No"} → ${value ? "Yes" : "No"}.${value ? " May coordinate and configure bots in this team." : " Additional managed-team access is removed."}`);
          continue;
        }
        // The same review shape the profile card uses: labeled before/after
        // lines, and SOUL.md as a line diff with the shared large-change
        // fallback — never a JSON.stringify blob of the instructions.
        if (key === "soul") {
          lines.push(...soulDiffLines(current?.soul ?? "", value as string));
        } else if (key === "fallback") {
          lines.push(`Backup AIs in order: ${backupText(current?.fallback)} → ${backupText(operation.fields.fallback)}`);
        } else if (key === "modelSelection") {
          lines.push(`Default engine/model: ${current ? `${modelSelectionText(current.modelSelection)} → ` : ""}${modelSelectionText(value as ModelSelection)}`);
          // An engine switch changes what the bot can do, not just its label:
          // show what the destination driver gains and loses. Same-instance
          // model or effort changes render nothing extra.
          if (current && typeof value === "object" && value !== null &&
              (value as ModelSelection).instanceId !== current.modelSelection.instanceId && this.options.driverCapabilities) {
            lines.push(...harnessCapabilityLines(
              this.options.driverCapabilities(current.modelSelection.instanceId),
              this.options.driverCapabilities((value as ModelSelection).instanceId),
            ));
          }
        } else {
          const before = current ? (key === "section" ? current.section || "General" : String(current[key as keyof BotRecord] ?? "")) : undefined;
          const after = key === "section" ? (value as string) || "General" : String(value);
          lines.push(`${FIELD_LABELS[key] ?? key}: ${current ? `"${before}" → ` : ""}"${after}"`);
        }
      }
    }
    if (!request.deletion && !request.pluginImport && !request.departments) {
      lines.push("\nThe new model applies across this bot's conversations. Existing permissions stay unchanged.");
      // Informed consent: creation locks the new bot down, and the owner
      // signs off on that whole state, not just the two facts named before.
      if (request.operations.some((operation) => operation.action === "create")) {
        lines.push("New bots stay owner-owned after creation: connected apps off, approvals at Ask, a private workspace by default, avatar untouched.");
      }
      lines.push("Existing execution permissions are unchanged.");
    }
    if (request.departments) lines.push(words[immediate ? "approval.departments.immediate" : "approval.departments.resumes"]);
    else lines.push(immediate ? "This conversation's approval level applies this request in the current turn without another confirmation." : `After this decision ${chief.chiefOfStaff ? "the Primary Bot" : `@${chief.name}`} continues once with the result.`);
    const undo = request.departments?.undoDepartments;
    const title = request.departments ? words[undo ? "approval.departments.undoTitle" : "approval.departments.title"]
      : request.deletion ? `Delete @${request.deletion.name}?`
      : request.pluginImport ? `Import ${request.pluginImport.plugin} as the team ${request.pluginImport.team}?`
      : request.suggestion ? `Add @${request.operations[0]?.fields.name} to the team?`
        : `Apply setup for ${request.operations.length} ${request.operations.length === 1 ? "bot" : "bots"}?`;
    const detail = lines.join("\n");
    return {
      title, subtitle: detail, options: request.departments ? [words[undo ? "approval.departments.undo" : "approval.departments.apply"], words["approval.action.cancel"]] : request.deletion ? ["Delete bot", "Cancel"] : request.pluginImport ? ["Import team", "Cancel"] : request.suggestion ? ["Add bot", "Not now"] : ["Apply setup", "Cancel"], requestId: request.requestId,
      tool: request.deletion ? "delete_bot" : request.pluginImport ? "import_plugin_team" : "set_up_team", teamSetupRequest: request,
      // #2091: what Always allow keeps on this card
      ownerRule: teamSetupRuleCandidate(request),
    };
  }

  private card(request: TeamSetupRequest, from?: RequestFrom) {
    const card = this.cardData(request);
    // applied without a card at Full (index.ts fullAccessForSource); full-access: proposal
    const message = this.options.store.appendMessage(request.threadId, { role: "bot", kind: "options", ...(from ? { from } : {}), card });
    const { title, subtitle: detail } = card;
    return { requestId: request.requestId, messageId: message.id, title, summary: title, detail };
  }

  private async apply(request: TeamSetupRequest, immediate = false, canCommit?: () => boolean, byRule = false): Promise<TeamSetupResult> {
    const receipt = this.options.store.bot(request.botId)?.lastTeamSetupReceipt;
    if (receipt?.requestId === request.requestId) return receipt.result;
    try {
      const revalidate = () => {
        // Deletion awaits inventory and teardown. A still-Full conversation
        // is not authority for an invocation that Stop/replacement revoked.
        if (immediate && canCommit && !canCommit()) throw new TeamSetupError("The requesting turn has expired; this setup was cancelled", 409);
        this.validate(request, true, immediate, byRule);
      };
      revalidate();
      if (request.pluginImport) {
        if (!this.options.importPlugin) throw new TeamSetupError("This server cannot import plugins as teams", 404);
        return await this.options.importPlugin(request);
      }
      if (request.departments) {
        const chief = this.chief(request.botId);
        const { before, next, adapter, owner } = this.departmentChange(chief, request);
        const renames = request.departments.renameTeams;
        const sameTurn = immediate || (request.proposingTurnHash && request.proposingTurnHash === this.turnHash(request.threadId));
        const proposing = sameTurn && !this.options.targetBusy(chief.id, request.threadId)
          ? { botId: chief.id, threadId: request.threadId } : undefined;
        const french = this.options.french?.(chief);
        adapter.write(chief, next, renames, proposing, french);
        try {
          const result = this.options.store.applyTeamSetup(request, request.departments.undoDepartments ? undefined :
            { before, revision: "v2:" + revision(next.registry ? next : adapter.read(chief)), owner, renames });
          adapter.settled?.(request.departments);
          return result;
        } catch (error) {
          if (this.options.store.bot(chief.id)?.lastTeamSetupReceipt?.requestId !== request.requestId) {
            adapter.write(chief, before, renames.map(({ from, to }) => ({ from: to, to: from })), proposing, french);
          }
          throw error;
        }
      }
      if (!request.deletion) return this.options.store.applyTeamSetup(request);
      await this.options.deleteBot(request.deletion.botId, revalidate, request);
      return { state: "applied", bots: [{ id: request.deletion.botId, name: request.deletion.name, action: "deleted" }], newTeams: [] };
    } catch (error) {
      const saved = this.options.store.bot(request.botId)?.lastTeamSetupReceipt;
      const detail = redactSecretsInText(error instanceof Error ? error.message : String(error));
      return saved?.requestId === request.requestId
        ? { ...saved.result, error: `The changes were saved, but cleanup needs attention: ${detail}` }
        : { state: error instanceof TeamSetupError ? "cancelled" : "failed", bots: [], newTeams: [], error: detail };
    }
  }

  private async applyImmediately(request: TeamSetupRequest, from?: RequestFrom, canCommit?: () => boolean, byRule?: { id: string; behavior: "allow" | "ask" | "deny"; description: string }) {
    // Capture the before/after description before applying. Only a settled
    // receipt is published, so no interactive card or second turn can start.
    const card = this.cardData(request, true);
    const words = request.departments && this.options.french?.(this.requester(request.botId, request)) ? frCatalog : en;
    let result = await this.apply(request, true, canCommit, Boolean(byRule));
    const title = request.departments ? words[result.state !== "applied" ? "approval.status.departmentsNotApplied"
      : request.departments.undoDepartments ? "approval.status.departmentsRestored" : "approval.status.departmentsApplied"]
      : result.state === "applied" ? (request.deletion ? `Deleted @${request.deletion.name}` : request.pluginImport ? `Imported ${request.pluginImport.team}` : "Team setup applied") : "Team setup not applied";
    let messageId: string | undefined;
    try {
      // the settled receipt of an applied or expired proposal; full-access: exempt
      messageId = this.options.store.appendMessage(request.threadId, { role: "bot", kind: "options", ...(from ? { from } : {}), card: {
        ...card, title, options: [], ...(result.state === "applied" ? { answered: "allow" as const } : { expired: true }), held: result.error, heldCode: heldCodeOf(result.error),
        ...(byRule ? { ruleSaved: byRule } : {}),
        teamSetupRequest: { ...request, result, resumed: true },
      } }).id;
    } catch (error) {
      // The atomic bot receipt remains authoritative if the chat write fails.
      const detail = redactSecretsInText(error instanceof Error ? error.message : String(error));
      result = { ...result, error: [result.error, `The result could not be added to the conversation: ${detail}`].filter(Boolean).join(" ") };
    }
    return { requestId: request.requestId, messageId, title, summary: title, detail: card.subtitle, applied: result.state === "applied", state: result.state, result };
  }

  async resolve(args: { botId: string; threadId: string; requestId: string; behavior: string }) {
    const message = this.options.store.messagesFor(args.threadId).find((item) => item.card?.requestId === args.requestId && item.card.teamSetupRequest);
    const card = message?.card, request = card?.teamSetupRequest;
    if (!message || !card || !request) return null;
    if (request.botId !== args.botId || request.threadId !== args.threadId || request.requestId !== args.requestId) throw new TeamSetupError("This setup belongs to another conversation", 403);
    if (args.behavior !== "allow" && args.behavior !== "deny") throw new TeamSetupError("Confirm or cancel this setup", 400);
    // Stop/dismiss can close a card without a setup decision. It must never
    // resurrect that review or wake the stopped conversation.
    if (card.answered || card.dismissed || card.expired) {
      const result = request.result ?? { state: "cancelled" as const, bots: [], newTeams: [], error: "This setup card was closed" };
      return { result, request: { ...request, result }, messageId: message.id, duplicate: true };
    }
    if (this.resolving.has(request.requestId)) throw new TeamSetupError("This setup is already being applied", 409);
    this.resolving.add(request.requestId);
    try {
      const receipt = this.options.store.bot(request.botId)?.lastTeamSetupReceipt;
      let result: TeamSetupResult;
      if (receipt?.requestId === request.requestId) result = receipt.result;
      else if (args.behavior === "deny") result = { state: "denied", bots: [], newTeams: [] };
      else result = await this.apply(request);
      // A setup that could not apply is dead, not denied: the card settles
      // expired with its options removed, so it stops looking actionable and
      // the one-line held note says to review a fresh proposal.
      const dead = result.state !== "applied" && result.state !== "denied";
      this.options.store.patchMessage(args.threadId, message.id, { card: { ...card, ...(dead ? { expired: true, options: [] } : { answered: result.state === "applied" ? "allow" : "deny" }), held: result.error, heldCode: heldCodeOf(result.error), teamSetupRequest: { ...request, result } } });
      return { result, request: { ...request, result }, messageId: message.id, duplicate: false };
    } finally { this.resolving.delete(request.requestId); }
  }
}
