import { FISH_TTS_MODELS, type FishTtsModel } from "../shared/fish-models.ts";
import { MAX_PARALLEL_PER_PERSON } from "../shared/parallel-tasks.ts";
import { MODE_MAX_EXPERTS } from "../shared/mode-models.ts";
import { z } from "zod";
import { normalizeImageGenerationUrl, type ImageGenerationConfig } from "../shared/image-generation.ts";
import {
  DEFAULT_DESKTOP_RESOURCES,
  MAX_DESKTOP_CPUS,
  MAX_DESKTOP_MEMORY_GB,
  MIN_DESKTOP_CPUS,
  MIN_DESKTOP_MEMORY_GB,
  type DesktopResources,
} from "./computer/container-limits.ts";
import { newBotDefaultsSchema, type NewBotDefaults } from "./bots/new-bot-defaults.ts";
import { loopDetectorConfigSchema, type LoopDetectorConfig } from "./safety/loop-detector.ts";
import { loopGuardConfigSchema, type LoopGuardConfig } from "./host/loop-guard.ts";
import { turnBudgetConfigSchema, type TurnBudgetConfig } from "./host/turn-budget.ts";
import { EFFORT_LEVELS } from "../shared/wire.ts";
import { isModelVariant, type InstanceConfigMap, type ModelSelection } from "./contracts.ts";
import { MAX_WINDOW_MINUTES } from "./cache-keepwarm.ts";
import { PROVIDER_ICON_PRESETS, providerIconError } from "../shared/provider-icon.ts";
import { featureConfigSchema, type FeatureConfig } from "./config-features.ts";
import { helperStoredShape, type HelperConfig } from "./helper-config.ts";
import type { MailSettings } from "./mail/mail-config.ts";
import { isPersonalBrowserProfileId } from "../shared/person-settings.ts";
import { browserEgressConfigSchema, type BrowserEgressConfig } from "./browser/egress/policy.ts";

const optionalText = z.string().optional();
const SSH_ALIAS = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const LEGACY_BROWSER_PROFILE_ID = /^[A-Za-z0-9_-]{1,40}$/;
const BROWSER_PROFILE_ID = /^[a-z0-9_-]{1,40}$/;

export { FISH_TTS_MODELS, type FishTtsModel };

export const DEFAULT_ROOM_TURN_TIMEOUT_MINUTES = 5;
export const MIN_ROOM_TURN_TIMEOUT_MINUTES = 1;
export const MAX_ROOM_TURN_TIMEOUT_MINUTES = 1_440;
/** Per-call ceiling for a bot's MCP tools (tools/call on the chat MCP
 * transport). 10 minutes matches the historic constant in
 * chat-mcp-tools.ts; a single tool call that runs longer is cut at this
 * deadline because its execution outcome can no longer be trusted. */
export const DEFAULT_MCP_CALL_TIMEOUT_MINUTES = 10;
export const MIN_MCP_CALL_TIMEOUT_MINUTES = 1;
export const MAX_MCP_CALL_TIMEOUT_MINUTES = 60;
export const DEFAULT_MAX_CONCURRENT_BOT_THREADS = 3;
export const MAX_CONCURRENT_BOT_THREADS = 16;
/** Bounds for threads.eventLogMaxBytes: the floor keeps the kept tail large
 * enough to still serve the event inspector's recent-line window; the
 * ceiling just rejects absurd hand edits. */
export const MIN_THREAD_EVENT_LOG_BYTES = 256 * 1024;
export const MAX_THREAD_EVENT_LOG_BYTES = 4 * 1024 * 1024 * 1024;
export const DEFAULT_LOCAL_VM_MODE = "shared" as const;
export const DEFAULT_LOCAL_VM_MAX_INSTANCES = 2;
export const MIN_LOCAL_VM_MAX_INSTANCES = 1;
export const MAX_LOCAL_VM_MAX_INSTANCES = 8;
/** Idle window before an unused Local VM is stopped: no turn on it, no
 * open viewer, no running command. Stopping removes only the disposable
 * container (this desktop image cannot safely resume); the durable folder
 * is kept and the next use starts it again. */
export const DEFAULT_LOCAL_VM_IDLE_TIMEOUT_MINUTES = 10;
export const MIN_LOCAL_VM_IDLE_TIMEOUT_MINUTES = 5;
export const MAX_LOCAL_VM_IDLE_TIMEOUT_MINUTES = 1_440;

export {
  DEFAULT_DESKTOP_RESOURCES,
  MAX_DESKTOP_CPUS,
  MAX_DESKTOP_MEMORY_GB,
  MIN_DESKTOP_CPUS,
  MIN_DESKTOP_MEMORY_GB,
  type DesktopResources,
};

export function isValidSshAlias(value: unknown): value is string {
  return typeof value === "string" && SSH_ALIAS.test(value);
}

const CDP_PORT = /^[0-9]{1,5}$/;
const CDP_URL = /^(https?|wss?):\/\/\S+$/i;

/** A bare TCP port (agent-browser's `--cdp <port>` shorthand) or an
 * http(s)/ws(s) URL to a Chrome DevTools Protocol endpoint. */
export function isValidCdpTarget(value: unknown): value is string {
  if (typeof value !== "string" || value === "") return false;
  if (CDP_PORT.test(value)) {
    const port = Number(value);
    return port >= 1 && port <= 65535;
  }
  return CDP_URL.test(value);
}

/** Keep the persisted VPS shape deliberately smaller than an SSH connection. */
export function normalizeVpsConfig(raw: unknown): { sshAlias?: string } {
  if (raw === undefined || raw === null) return {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("vps must be an object containing an SSH config alias");
  }
  const alias = (raw as Record<string, unknown>).sshAlias;
  if (alias === undefined || alias === "") return {};
  if (!isValidSshAlias(alias)) {
    throw new Error("vps.sshAlias must be a simple SSH config alias (letters, numbers, dot, dash, or underscore)");
  }
  return { sshAlias: alias };
}

const vpsConfigSchema = z.object({
  sshAlias: z.string().refine((value) => value === "" || isValidSshAlias(value), {
    message: "must be a simple SSH config alias",
  }).optional(),
});
/** Attach a bot's browser to a Chrome the operator already has running,
 * instead of agent-browser spawning its own (#1396). Deliberately a
 * server-owned config field, not an env-var passthrough: the ambient
 * process environment must never redirect a bot's browser
 * (server/browser/browser-live.test.ts pins this guarantee down). */
const browserEngineConfigSchema = z.object({
  attachCdpUrl: z.string().trim().max(2048).refine((value) => value === "" || isValidCdpTarget(value), {
    message: "browserEngine.attachCdpUrl must be a CDP port (1-65535) or an http(s)/ws(s) URL",
  }).optional(),
  /** What the bots' browsers may reach past the public internet
   * (server/browser/egress/policy.ts, port of upstream). */
  egress: browserEgressConfigSchema.optional(),
  idleTimeoutMinutes: z.number().int().min(1).max(60).optional(), // an unused browser closes after this (browserIdleMs)
});
const roomConfigSchema = z.object({
  automaticReplies: z.number().int().positive().optional(),
  turnTimeoutMinutes: z
    .number()
    .int()
    .min(MIN_ROOM_TURN_TIMEOUT_MINUTES)
    .max(MAX_ROOM_TURN_TIMEOUT_MINUTES).optional(),
});
const mcpConfigSchema = z.object({
  /** Ceiling (minutes) for one bot MCP tool call. Missing values resolve to
   * 10, preserving the historic chat-mcp-tools constant. */
  callTimeoutMinutes: z
    .number()
    .int()
    .min(MIN_MCP_CALL_TIMEOUT_MINUTES)
    .max(MAX_MCP_CALL_TIMEOUT_MINUTES)
    .optional(),
}).strict();
/** Isolation for bot desktops. Migration note (issue #1654): switching
 * modes changes lease keys and vm-home directories, so desktops cold-start
 * under the new mode — a pool seat lives in vm-homes/pool-N — while the old
 * mode's workspaces stay on disk until removed. maxInstances caps per-bot
 * desktops in per-bot mode, or the pool's seat count in pool mode; it is
 * not a total across modes. Default stays "shared". */
const localVmConfigSchema = z.object({
  mode: z.enum(["shared", "per-bot", "pool"]).optional(),
  maxInstances: z
    .number()
    .int()
    .min(MIN_LOCAL_VM_MAX_INSTANCES)
    .max(MAX_LOCAL_VM_MAX_INSTANCES)
    .optional(),
  idleTimeoutMinutes: z
    .number()
    .int()
    .min(MIN_LOCAL_VM_IDLE_TIMEOUT_MINUTES)
    .max(MAX_LOCAL_VM_IDLE_TIMEOUT_MINUTES)
    .optional(),
  /** Each desktop's memory limit in GiB, with no swap beyond it; 4 when unset. New desktops take a change; on Docker and Podman a stopped one takes it when it next starts. */
  memoryGb: z.number().int().min(MIN_DESKTOP_MEMORY_GB).max(MAX_DESKTOP_MEMORY_GB).optional(),
  /** Each desktop's CPU limit; 2 when unset. Docker refuses more CPUs than its engine has. */
  cpus: z.number().int().min(MIN_DESKTOP_CPUS).max(MAX_DESKTOP_CPUS).optional(),
});
/** A named, shareable browser session ("Work", "Client A"). The id names a
 * durable Electron partition; user-controlled characters never reach it. */
const browserProfileSchema = z.object({
  // "guest" is the throwaway session's reserved id, never a saved profile
  // Lowercase is part of the storage contract: durable Chromium partition
  // directories would otherwise collide on case-insensitive filesystems.
  id: z.string().regex(BROWSER_PROFILE_ID).refine((id) => id !== "guest", "guest is reserved")
    // a person's own profile ids (shared/person-settings.ts, #1098)
    .refine((id): boolean => !isPersonalBrowserProfileId(id), "mine- ids are a person's own profiles"),
  name: z.string().trim().min(1).max(40),
}).strict();
// #567 accepted mixed-case and duplicate ids. This schema exists only at the
// persisted-data boundary so an existing config can be read and migrated;
// API patches and save inputs continue to use browserProfileSchema above.
const legacyBrowserProfileSchema = z.object({
  id: z.string().regex(LEGACY_BROWSER_PROFILE_ID).refine((id) => id !== "guest", "guest is reserved"),
  name: z.string().trim().min(1).max(40),
  /** Exact #567 Electron partition identity. This is persisted only by the
   * migration boundary; config PATCH callers cannot choose or redirect it. */
  partitionId: z.string().regex(LEGACY_BROWSER_PROFILE_ID).refine((id) => id !== "guest", "guest is reserved").optional(),
}).strict();

interface StoredBrowserProfileMigration {
  profiles: BrowserProfile[];
  /** Exact legacy id to its first canonical entry. Duplicate legacy ids are
   * inherently ambiguous, so bots deterministically retain the first one. */
  aliases: ReadonlyMap<string, string>;
}

function suffixedBrowserProfileId(base: string, unavailable: ReadonlySet<string>): string {
  for (let suffix = 2; ; suffix += 1) {
    const ending = `-${suffix}`;
    const candidate = `${base.slice(0, 40 - ending.length)}${ending}`;
    if (candidate !== "guest" && !unavailable.has(candidate)) return candidate;
  }
}

export function migrateStoredBrowserProfiles(
  profiles: Array<z.output<typeof legacyBrowserProfileSchema>>,
): StoredBrowserProfileMigration {
  const requestedPartitions = profiles.map((profile) => profile.partitionId ?? profile.id);
  const rawBases = profiles.map((profile) => profile.id.toLowerCase());

  // Canonical logical ids must be stable even if bots.json is migrated before
  // config.json is rewritten. Give an exact lowercase spelling first claim on
  // its id, then the first case variant. Generated ids avoid every legacy base
  // and partition spelling, so applying the same legacy alias map again cannot
  // reinterpret a previously migrated bot reference.
  const canonicalIds: Array<string | undefined> = Array(profiles.length).fill(undefined);
  const used = new Set<string>();
  const baseOwner = new Map<string, number>();
  rawBases.forEach((base, index) => {
    if (base === "guest") return;
    const current = baseOwner.get(base);
    if (current === undefined || (profiles[index]!.id === base && profiles[current]!.id !== base)) {
      baseOwner.set(base, index);
    }
  });
  for (const [base, index] of baseOwner) {
    canonicalIds[index] = base;
    used.add(base);
  }
  const reserved = new Set([
    "guest",
    ...rawBases,
    ...requestedPartitions.map((partitionId) => partitionId.toLowerCase()),
  ]);
  rawBases.forEach((base, index) => {
    if (canonicalIds[index] !== undefined) return;
    const id = suffixedBrowserProfileId(base, new Set([...reserved, ...used]));
    canonicalIds[index] = id;
    used.add(id);
  });

  // Chromium partition directories collide by case on Windows and default
  // macOS volumes. Pick one safe owner for every case-folded identity. Prefer
  // the profile whose canonical id matches that partition; every loser gets a
  // new partition named after its collision-safe logical id.
  const partitionWinner = new Map<string, number>();
  requestedPartitions.forEach((partitionId, index) => {
    const folded = partitionId.toLowerCase();
    const current = partitionWinner.get(folded);
    if (current === undefined) {
      partitionWinner.set(folded, index);
      return;
    }
    const score = (candidate: number) => canonicalIds[candidate] === folded ? 1 : 0;
    if (score(index) > score(current)) partitionWinner.set(folded, index);
  });

  let effectivePartitions = requestedPartitions.map((partitionId, index) =>
    partitionWinner.get(partitionId.toLowerCase()) === index ? partitionId : canonicalIds[index]!,
  );

  // An earlier implementation could produce a cycle such as
  // `foo-2 -> partition foo-2-2` and `foo-2-2 -> partition FOO-2`. The
  // partitions are distinct today, but deleting and re-adding either id would
  // join the other account. Move the *logical id owner* to a fresh id while
  // retaining both exact durable partitions. Fresh ids avoid every raw id, so
  // the old->new bot aliases below remain fixed points across repeated starts.
  const conflictingIdOwners = new Set<number>();
  canonicalIds.forEach((id, owner) => {
    effectivePartitions.forEach((partitionId, partitionOwner) => {
      if (partitionOwner !== owner && partitionId.toLowerCase() === id) conflictingIdOwners.add(owner);
    });
  });
  const unavailable = new Set([...reserved, ...used]);
  for (const owner of conflictingIdOwners) {
    const id = suffixedBrowserProfileId(rawBases[owner]!, unavailable);
    canonicalIds[owner] = id;
    unavailable.add(id);
  }
  if (conflictingIdOwners.size > 0) {
    effectivePartitions = requestedPartitions.map((partitionId, index) =>
      partitionWinner.get(partitionId.toLowerCase()) === index ? partitionId : canonicalIds[index]!,
    );
  }

  const aliases = new Map<string, string>();
  const canonical: BrowserProfile[] = profiles.map((profile, index) => {
    const id = canonicalIds[index]!;
    const partitionId = effectivePartitions[index]!;
    const migrated: BrowserProfile = { id, name: profile.name };
    if (partitionId !== id) migrated.partitionId = partitionId;
    // Exact duplicates are inherently ambiguous. Preserve the first mapping;
    // later duplicate records get isolated ids but existing bot references
    // cannot be distinguished from the first record.
    if (!aliases.has(profile.id)) aliases.set(profile.id, id);
    return migrated;
  });
  return { profiles: canonical, aliases };
}

export const legacyBrowserProfilesSchema = z.array(legacyBrowserProfileSchema).max(20);
export const storedBrowserProfilesSchema = legacyBrowserProfilesSchema.transform(
  (profiles) => migrateStoredBrowserProfiles(profiles).profiles,
);
const browserProfilesSchema = z.array(browserProfileSchema).max(20).superRefine((profiles, ctx) => {
  const seen = new Set<string>();
  profiles.forEach((profile, index) => {
    if (!seen.has(profile.id)) {
      seen.add(profile.id);
      return;
    }
    ctx.addIssue({
      code: "custom",
      path: [index, "id"],
      message: `browser profile id ${profile.id} is duplicated`,
    });
  });
});
/** First-run progress. Kept in the workspace config rather than a browser so
 * it survives cleared site data and is shared by every paired client. Hint
 * ids are short renderer-chosen slugs; the list is capped so a buggy client
 * cannot grow the file without bound. */
const onboardingConfigSchema = z.object({
  /** ISO timestamp of finishing (or skipping to the end of) the welcome flow. */
  completedAt: z.string().trim().max(40).optional(),
  /** Which welcome flow was completed; a newer flow may re-show itself. */
  version: z.number().int().min(0).max(1000).optional(),
  reelSeen: z.boolean().optional(),
  hintsSeen: z.array(z.string().trim().min(1).max(60)).max(100).optional(),
  /** The desktop launch screen's choice: no server (solo) or an
   * organization server (src/lib/launch.ts). */
  launchMode: z.enum(["solo", "server"]).optional(),
  /** OMB Cloud home only: when a bot's turn first finished on this machine
   * (cloud-home.ts firstCloudTurnPatch). Written by the server, read by the
   * Cloud's setup checklist. */
  firstTurnAt: z.string().trim().max(40).optional(),
}).strict();
export const instanceConfigSchema = z.object({
  driver: z.string().min(1),
  displayName: optionalText,
  accentColor: optionalText,
  icon: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("preset"), preset: z.enum(PROVIDER_ICON_PRESETS) }).strict(),
    z.object({ kind: z.literal("custom"), dataUrl: z.string() }).strict()
      .refine((icon) => providerIconError(icon) === null, { message: "Invalid provider icon" }),
  ]).optional(),
  environment: z.record(z.string(), z.string()).optional(),
  enabled: z.boolean().optional(),
  access: z.enum(["subscription", "custom", "api"]).optional(),
  // #4435: the person an added account belongs to (organization server)
  ownerPrincipalId: optionalText,
  config: z.json().optional(),
});
const instanceConfigMapSchema = z.record(z.string(), instanceConfigSchema);
const defaultModelSelectionSchema = z.object({
  instanceId: z.string().trim().min(1).max(200),
  model: z.string().trim().min(1).max(500),
  effort: z.enum(EFFORT_LEVELS).optional(),
  variant: z.string().refine(isModelVariant, "invalid model variant").optional(),
}).refine((selection) => selection.variant === undefined || selection.effort === undefined,
  "choose either a model variant or an effort level");
const automaticRecoverySchema = z.object({
  enabled: z.boolean(),
  backup: defaultModelSelectionSchema.optional(),
}).strict().refine((recovery) => !recovery.enabled || recovery.backup !== undefined,
  { message: "Choose a backup model before enabling automatic recovery", path: ["backup"] });
/** Prompt-cache keep-warm (server/cache-keepwarm.ts). On by default; a bot's
 * own `cacheKeepWarm` can turn it off. `enabled: false` in config turns the
 * workspace default off. */
const cacheKeepWarmSchema = z.object({
  enabled: z.boolean(),
  windowMinutes: z.number().int().min(15).max(MAX_WINDOW_MINUTES).optional(),
}).strict();

const threadsConfigSchema = z.object({
  maxGlobalTurns: z.number().int().positive().optional(),
  maxConcurrentPerBot: z.number().int().min(1).max(MAX_CONCURRENT_BOT_THREADS),
  /** Parallel tasks (shared/parallel-tasks.ts) one person may have running on
   * one bot at once; more wait for one of theirs to finish. Absent: 3. */
  maxParallelPerPerson: z.number().int().min(1).max(MAX_PARALLEL_PER_PERSON).optional(),
  /** Cap each per-thread events/ and native/ NDJSON log at this many
   * bytes; absent (the default) keeps today's unbounded growth (#1280). */
  eventLogMaxBytes: z.number().int().min(MIN_THREAD_EVENT_LOG_BYTES).max(MAX_THREAD_EVENT_LOG_BYTES).optional(),
  /** Days a closed or archived thread's event logs survive (#1280).
   * Absent keeps them forever. */
  eventLogRetentionDays: z.number().int().min(1).max(3650).optional(),
}).strict();
/** PATCH threads: every knob is independently patchable, and null clears an
 * event-log knob back to its absent (off) default. */
export const threadsPatchSchema = threadsConfigSchema.extend({
  maxGlobalTurns: threadsConfigSchema.shape.maxGlobalTurns.nullable(),
  maxConcurrentPerBot: threadsConfigSchema.shape.maxConcurrentPerBot.optional(),
  maxParallelPerPerson: z.number().int().min(1).max(MAX_PARALLEL_PER_PERSON).nullable().optional(),
  eventLogMaxBytes: threadsConfigSchema.shape.eventLogMaxBytes.nullable(),
  eventLogRetentionDays: threadsConfigSchema.shape.eventLogRetentionDays.nullable(),
});
export const appConfigSchema = z.object({
  /** Verified by the dedicated domain endpoint, never a generic config patch. */
  customDomain: z.string().optional(),
  /** Who may sign in with an emailed code (server/auth/account-signin.ts):
   * addresses or `@domain` entries; admins get every scope, members chat only. */
  signIn: z.object({ admins: z.array(z.string().max(320)).max(500).optional(), members: z.array(z.string().max(320)).max(5000).optional() }).optional(),
  // Slice 8: the interim organization (`org`) was removed; an older
  // config.json that still has it loads, the key is dropped on read and
  // never written back. A solo server keeps its email sign-in list,
  // invitations and mail transport (above and below).
  /** Organization server settings (SAGAX_IDENTITY=perspicax, slice 3). The
   * slice 3 switch `memberBotsUseOrgKey` was retired on 2026-10-01 (the
   * organization's key now serves whenever an admin set one,
   * engine-credentials.ts): an older config.json that still has it loads,
   * the key is dropped on read and removed at the next start
   * (dropRetiredOrganizationKeys). */
  organization: z.object({
    /** Slice 8: the window to attach people from before Perspicax
     * (server/interim-attach-routes.ts), written at the first organization
     * start that found any. */
    interimAttach: z.object({ since: z.number().finite().nonnegative(), days: z.number().int().min(0).max(90) }).optional(),
    /** Whether bots of the organization may run with Full access
     * (server/org/org-full-access.ts). Absent means allowed; an admin turns it
     * off in Settings > Organization. */
    allowFullAccess: z.boolean().optional(),
    /** 2026-10-16: a bot a member owns runs its commands in its owner's
     * own isolated environment (their server environment, their Local VM)
     * without an approval card (server/people/member-environment.ts). Absent means
     * on; an admin turns it off in Settings > Organization. */
    memberEnvironmentAutonomy: z.boolean().optional(),
    /** 2026-10-16: new threads start confidential unless the person
     * says otherwise (server/threads/confidential-threads.ts). Absent means off; an
     * admin turns it on in Settings > Organization. */
    confidentialThreadsByDefault: z.boolean().optional(),
    /** 2026-10-16: a bot a member owns runs its Auto and Auto-accept edits
     * levels as such unless this is false (server/approvals/member-auto-approval.ts).
     * Absent means allowed; an admin turns it off in Settings >
     * Organization. */
    memberAutoApproval: z.boolean().optional(),
    /** 2026-10-18: whether people may export their credential vault in clear
     * (Settings > Credentials > Export, server/routes/credential-vault.ts).
     * Absent means allowed; an admin turns it off in Settings >
     * Organization. Organization servers only; a solo server always allows. */
    allowVaultExport: z.boolean().optional(),
    /** #2193: whether people may use their Linked Grok bridge. Absent
     * means allowed; an admin turns it off without clearing sealed keys. */
    allowGrokBridge: z.boolean().optional(),
    /** When the one-time pass, the first time the setting above was off,
     * set members' saved Auto and Auto-accept edits levels back to Ask
     * (server/approvals/member-auto-approval.ts). */
    memberAutoResetAt: z.number().finite().nonnegative().optional(),
    /** Where bots' Claude Code plugins may come from (server/bots/bot-plugins.ts).
     * Absent means any marketplace; an admin may keep a list. */
    pluginMarketplaces: z.union([
      z.object({ mode: z.literal("any") }).strict(),
      z.object({ mode: z.literal("list"), allow: z.array(z.string().max(300)).max(100) }).strict(),
    ]).optional(),
    /** The organization's GitHub OAuth App (device flow) for "Connecter
     * GitHub"; SAGAX_GITHUB_CLIENT_ID provides a default. */
    githubClientId: z.string().max(128).optional(),
    /** 2026-10-08, the console's Settings: the engine instances bots may be
     * switched to from the console. Absent means every engine. */
    allowedEngines: z.array(z.string().max(80)).max(100).optional(),
    /** 2026-11-25: catalog engines the organization hid from its list and
     * from everyone's model menus (Perspicax, Model providers), for new
     * choices only: a bot already on one keeps it (D-20261126-018).
     * `allowedEngines` is not changed. */
    hiddenEngines: z.array(z.string().max(80)).max(100).optional(),
    /** 2026-10-30: a member may run an engine outside `allowedEngines` on
     * their own subscription or key (the #1098 exception, now the admin's
     * choice). Absent or false: an engine off the list is off for everyone,
     * admins included. */
    ownAccountsOutsideList: z.boolean().optional(),
    /** #5180: personal API keys inside the organization. Absent means on.
     * An admin sets false to turn them off. */
    personalKeys: z.boolean().optional(),
    /** 2026-10-30 (lot 2): models the organization turned off, as
     * `<engine>/<model>` (shared/offered-models.ts). Off for everyone. */
    disabledModels: z.array(z.string().max(300)).max(2000).optional(),
    /** #1098: folders of the server's disk an admin opened to members as
     * working folders, keyed by principal id or `*` for every member
     * (server/people/member-folders.ts). */
    memberFolders: z.record(z.string().max(200), z.array(z.string().max(1024)).max(50)).optional(),
    /** #1940: days before a pending approval leaves the inbox (0 = never).
     * Absent follows SAGAX_PENDING_APPROVAL_EXPIRE_DAYS, then 7. */
    pendingApprovalExpireDays: z.number().int().min(0).max(365).optional(),
  }).optional(),
  /** When stored person references became principal ids (server/people/identity-migration.ts). */
  identityMigratedAt: z.number().optional(),
  /** When every bot thread got its owner (server/threads/thread-privacy.ts). */
  privateThreadsMigratedAt: z.number().optional(),
  invites: z.array(z.object({
    token: z.string().min(1),
    email: z.string().max(320),
    createdAt: z.number(),
    expiresAt: z.number(),
    usedAt: z.number().optional(),
    revokedAt: z.number().optional(),
  })).max(5000).optional(),
  /** Mail transport for server-issued sign-in codes and invitations
   * (server/mail/mail-config.ts, server/mail/mailer.ts). Saved by Settings > Email
   * (server/mail/mail-routes.ts), never by a generic config patch; a saved field
   * wins over its SAGAX_MAIL_* environment default. */
  mail: z.object({
    provider: z.enum(["smtp", "sendgrid", "twilio"]).optional(),
    from: optionalText,
    fromName: optionalText,
    smtp: z.object({
      host: optionalText,
      port: z.number().int().min(1).max(65535).optional(),
      secure: z.enum(["tls", "starttls", "none"]).optional(),
      user: optionalText,
      password: optionalText,
    }).optional(),
    sendgrid: z.object({ apiKey: optionalText }).optional(),
    twilio: z.object({ apiKeySid: optionalText, apiKeySecret: optionalText }).optional(),
  }).optional(),
  defaultModelSelection: defaultModelSelectionSchema.optional(),
  automaticRecovery: automaticRecoverySchema.optional(),
  cacheKeepWarm: cacheKeepWarmSchema.optional(),
  newBotDefaults: newBotDefaultsSchema.optional(),
  /** CLI-only launch preferences. Never enable remote access implicitly. */
  cliStartup: z.object({
    access: z.enum(["local", "tunnel", "tailscale", "public-url"]),
    publicUrl: z.string().url().optional(),
    phone: z.enum(["ios", "android"]).optional(),
  }).optional(),
  mistral: z.object({ key: optionalText }).optional(),
  cerebras: z.object({ key: optionalText }).optional(),
  groq: z.object({ key: optionalText, url: optionalText }).optional(),
  meta: z.object({ key: optionalText, url: optionalText }).optional(),
  /** DeepSeek API key for the DeepSeek Harness engine (`dsh`). */
  deepseek: z.object({ key: optionalText }).optional(),
  xai: z.object({ key: optionalText, url: optionalText }).optional(),
  /** Anthropic API key for Claude Code billed per token, handed only to
   * Claude instances; `url` only for a proxy or a test double. Never a
   * personal-login OAuth token. */
  anthropic: z.object({ key: optionalText, url: optionalText, everyClaudeBot: z.boolean().optional() }).optional(),
  /** OpenAI's own API key, for the `openai` instance only. Codex keeps its
   * own ChatGPT or API login and never reads this. */
  openai: z.object({ key: optionalText }).optional(),
  /** OpenRouter key, for the `openrouter` instance only. */
  openrouter: z.object({ key: optionalText }).optional(),
  /** Monthly spend limit for the whole workspace, against the cost engines
   * report to the usage ledger. Enforced while the `budgets` feature is on:
   * always in the source-available edition (server/enterprise.ts). */
  budgets: z
    .object({
      monthlyUsd: z.number().min(0).max(1_000_000).optional(),
      warnAtPercent: z.number().int().min(1).max(100).optional(),
    })
    .optional(),
  /** The operator's own sell prices per million tokens, keyed by model id,
   * `driver/model`, or `default`. Read while the `billing` feature is on:
   * always in the source-available edition. */
  billing: z
    .object({
      currency: z.string().regex(/^[A-Z]{3}$/).optional(),
      prices: z
        .record(
          z.string().min(1).max(160),
          z.object({
            inputPerMillion: z.number().min(0).max(1_000_000),
            outputPerMillion: z.number().min(0).max(1_000_000),
            cachedInputPerMillion: z.number().min(0).max(1_000_000).optional(),
          }),
        )
        .optional(),
    })
    .optional(),
  /** `model` seeds the default selection; `provider` pins an OpenRouter
   * upstream (e.g. "fireworks"). Both are non-secret and optional. */
  openaiCompat: z
    .object({ key: optionalText, url: optionalText, model: optionalText, provider: optionalText })
    .optional(),
  /** 2026-10-30: the keys of the named OpenAI-compatible servers added from
   * the app (server/openai-compat-servers.ts), by engine instance id. Each
   * server's name and address live in its `instances` entry; only the key
   * is here, write-only, handed to that one instance. `ownerPrincipalId`
   * (#2054): the person's own server on an organization host; absent means
   * org-wide (an organization admin's only to change). */
  openaiCompatServers: z.record(z.string().max(80), z.object({
    key: optionalText,
    ownerPrincipalId: optionalText,
  }).strict()).optional(),
  /** 2026-10-30 (lot 2): on a solo server, the models its person turned off
   * (`<engine>/<model>`, shared/offered-models.ts). */
  disabledModels: z.array(z.string().max(300)).max(2000).optional(),
  /** #2050: on a solo server, the models its person starred in the model
   * selector (`<engine>/<model>`, shared/offered-models.ts). */
  favoriteModels: z.array(z.string().max(300)).max(40).optional(),
  /** #4329 lot 5: on a solo server, what runs its person's bots for each
   * provider ("Runs with"), `{ <provider id>: <driver kind> }`. */
  harnessByProvider: z.record(z.string().max(120), z.string().max(61)).optional(),
  /** #4417: on a solo server, its person's default context size per
   * provider, `{ <provider id>: <tokens> }` (shared/context-size.ts). */
  contextByProvider: z.record(z.string().max(120), z.number().int().min(1_000).max(100_000_000)).optional(),
  /** #5014: on a solo server, its person's account strategy per provider,
   * `{ <provider id>: { strategy, threshold } }` (shared/account-switch.ts). */
  accountSwitchByProvider: z.record(z.string().max(120), z.object({
    strategy: z.enum(["high-water", "most-free", "fill-up"]),
    threshold: z.number().int().min(10).max(100),
  })).optional(),
  /** A solo server's person: learned routing among their accounts. Off until set. */
  learnedRouting: z.boolean().optional(),
  summaryModel: z.object({ instanceId: z.string().trim().min(1).max(200), model: z.string().trim().min(1).max(200) }).nullable().optional(),
  /** M-20261125-074: on a solo server, its person's own modes: the model
   * (and reasoning) of Fast and Expert, Heavy's experts (shared/mode-models.ts). */
  modeModels: z.object({
    fast: z.object({ instanceId: z.string().min(1).max(200), model: z.string().min(1).max(200), effort: z.enum(EFFORT_LEVELS).optional() }).optional(),
    expert: z.object({ instanceId: z.string().min(1).max(200), model: z.string().min(1).max(200), effort: z.enum(EFFORT_LEVELS).optional() }).optional(),
    heavy: z.array(z.object({ instanceId: z.string().min(1).max(200), model: z.string().min(1).max(200) })).max(MODE_MAX_EXPERTS).optional(),
  }).optional(),
  /** Historical config section name "box" (the persisted config.json key); the
   * provider is Boat now and the key is kept for compatibility. */
  box: z.object({ token: optionalText }).optional(),
  vps: vpsConfigSchema.optional(),
  /** Optional OpenCode key; persisted write-only and passed only to its child.
   * `providerKeys`: keys for OpenCode's other providers (Venice, Groq…) by the
   * environment name OpenCode reads, also write-only and only for its child.
   * Settings changes go through mergeOpenCodeProviderKeys; the stored copy
   * is read loosely (storedAppConfigSchema). */
  opencodeGo: z.object({ apiKey: optionalText, providerKeys: z.record(z.string(), z.string()).optional() }).optional(),
  /** Voice settings and the selected voice id. `provider` picks the
   * engine: "elevenlabs" (default; needs `key`), "fish" (needs its own
   * `fishKey`; `fishModel` picks its speech model), "system" (the Mac's
   * built-in voices, no key), "xai" (Grok TTS, on the xAI key `xai.key`
   * since 2026-10-14), or "chatterbox" (a local OpenAI-compatible
   * Chatterbox server; `baseUrl` and `model` are settings, not secrets).
   * `xaiKey` is the Grok voice key of older builds, read only to fold it
   * into `xai.key` (migrateGrokVoiceKey, loadConfig, foldGrokVoiceKeyPatch). */
  tts: z.object({
    key: optionalText,
    fishKey: optionalText,
    xaiKey: optionalText,
    voice: optionalText,
    provider: z.enum(["elevenlabs", "fish", "system", "chatterbox", "xai"]).optional(),
    baseUrl: z
      .string()
      .trim()
      .max(2048)
      .refine((value) => !value || /^https?:\/\//i.test(value), "the Chatterbox server address must start with http:// or https://")
      .optional(),
    model: optionalText,
    fishModel: z.enum(FISH_TTS_MODELS).optional(),
  }).optional(),
  /** The decision model (server/decider): a fast classifier that picks
   * things for bots, starting with who answers a room message. `key` is
   * write-only like every credential; `baseUrl` points at a Jev-compatible
   * server instead of TypeSafe's (an operator setting with no UI); `jobs`
   * switches each decision on or off. Not `decisions`: that section is the
   * authorization log's retention. */
  decider: z.object({
    enabled: z.boolean().optional(),
    provider: z.enum(["jev", "local", "off"]).optional(),
    /** #8129: with `provider: "local"`, the announced decision model that
     * was picked: its provider in the provider list, its announced name and,
     * for a computer's server, that server's stable id (`endpoint`). Never
     * an address: that comes from the announced sources. */
    source: z.object({ id: z.string().trim().min(1).max(200), model: z.string().trim().min(1).max(200), endpoint: z.string().trim().min(1).max(64).optional() }).optional(),
    key: optionalText,
    baseUrl: z
      .string()
      .trim()
      .max(2048)
      .refine((value) => !value || /^https?:\/\//i.test(value), "the decision model address must start with http:// or https://")
      .optional(),
    jobs: z.object({ roomRouting: z.boolean().optional(), taskClass: z.boolean().optional() }).optional(),
  }).optional(),
  /** Live calls use the OpenAI provider. `voice` is a built-in voice name. */
  live: z.object({
    voice: z.string().trim().max(40).regex(/^[a-z]*$/, "a Live voice is a lowercase built-in voice name").optional(),
    readTypedReplies: z.boolean().optional(),
    idleMinutes: z.number().int().min(1).max(60).optional(),
  }).optional(),
  /** Avatar provider credentials stay separate; choosing a router never reuses a cloud key. */
  imageGen: z.object({
    provider: z.enum(["openai", "xai", "custom"]).optional(),
    key: optionalText,
    customApiKey: optionalText,
    customUrl: z.string().trim().max(2048).transform((value, ctx) => {
      if (!value) return "";
      try { return normalizeImageGenerationUrl(value); } catch (error) {
        ctx.addIssue({ code: "custom", message: (error as Error).message });
        return z.NEVER;
      }
    }).optional(),
    customModel: z.string().trim().max(200).refine(
      (value) => !["\r", "\n", "\0"].some((character) => value.includes(character)),
      "Use a model ID without control characters",
    ).optional(),
  }).optional(),
  /** Non-secret profile details; aboutMe is shared with every bot. */
  profile: z.object({
    name: optionalText,
    email: optionalText,
    aboutMe: z.string().max(24_000).optional(),
    avatarUrl: z.string().max(300_000).optional(),
  }).optional(),
  /** UI language override (BCP-47, lowercase). Empty/absent = follow the
   * system language. Unknown tags degrade to English in the renderer. */
  language: optionalText,
  rooms: roomConfigSchema.optional(),
  mcp: mcpConfigSchema.optional(),
  context: z.object({
    rebuildBytes: z.number().int().min(1_024).max(1_000_000).optional(),
    compactAt: z.number().positive().max(10_000_000).optional(),
    autoCompact: z.boolean().optional(),
    /** Debugging only, never in the app: bots whose threads Sagax does not
     * fold on its own. Their engines then compact the way they would
     * without Sagax, and the person may notice it. */
    autoCompactOffBots: z.array(z.string().min(1).max(200)).max(1_000).optional(),
    /** Before a bot's room turn, start a fresh provider session once its
     * context in that room reaches this (fraction below 1, or a token
     * count). Default 0.9; autoCompact: false turns it off too. */
    roomCompactAt: z.number().positive().max(10_000_000).optional(),
    /** Hours of quiet after which a thread's engine session is not resumed
     * but rebuilt from Sagax's summary (server/auth/stale-session.ts; default 6,
     * 0 turns the check off). */
    staleSessionHours: z.number().min(0).max(24 * 365).optional(),
    /** Saved engine session size (bytes) past which it is not resumed
     * (default 2 MB, 0 off), once quiet for staleSessionColdMinutes.
     * Engines that report no size: time only. */
    staleSessionBytes: z.number().int().min(0).max(10_000_000_000).optional(),
    /** Minutes of quiet before the size check applies (default 60). */
    staleSessionColdMinutes: z.number().min(0).max(24 * 60 * 30).optional(),
  }).optional(),
  /** Stops a run that repeats itself (server/safety/loop-detector.ts). Absent
   * fields take the defaults; `enabled: false` turns it off. */
  loopDetector: loopDetectorConfigSchema.optional(),
  /** Opt-in shell-failure streak guard (server/host/loop-guard.ts). Separate
   * from loopDetector (identical-call loops). Off unless enabled or
   * SAGAX_LOOP_GUARD=1. */
  loopGuard: loopGuardConfigSchema.optional(),
  turnBudget: turnBudgetConfigSchema.optional(),
  /** Memory upkeep timing, for bots with Memory upkeep switched on. */
  memory: z.object({
    /** Quiet time after a turn before its facts are captured (ms). */
    captureQuietMs: z.number().int().min(1_000).max(24 * 60 * 60_000).optional(),
    /** Local hour (0-23) after which the nightly tidy-up runs. */
    tidyHour: z.number().int().min(0).max(23).optional(),
    /** Recall by meaning beside FTS5 (server/recall/semantic-index.ts). On unless
     * false, or SAGAX_SEMANTIC_RECALL=0. */
    semanticRecall: z.boolean().optional(),
    /** An OpenAI-compatible embeddings endpoint the person runs (Ollama,
     * LM Studio, a local MLX server): `http://127.0.0.1:11434/v1`. Empty:
     * the built-in vectors only. */
    embeddingsUrl: z.string().max(2_000).refine((value) => value === "" || /^https?:\/\/[^\s]+$/i.test(value), "an http(s) address").optional(),
    /** The embedding model that endpoint serves, e.g. `nomic-embed-text`. */
    embeddingsModel: z.string().max(200).optional(),
  }).strict().optional(),
  /** Routines a bot creates through the approval flow. */
  routines: z.object({
    /** Start them paused (default true): the owner resumes them when ready. */
    newPaused: z.boolean().optional(),
  }).strict().optional(),
  threads: threadsConfigSchema.optional(),
  /** The authorization decision log (server/decision-log.ts): days of month
   * files kept, at least; SAGAX_DECISION_RETENTION_DAYS wins when set. */
  decisions: z.object({ retentionDays: z.number().int().min(1).max(3650).optional() }).strict().optional(),
  localVm: localVmConfigSchema.optional(),
  features: featureConfigSchema.optional(),
  onboarding: onboardingConfigSchema.optional(),
  /** CDP attach target for a bot's browser; see browserEngineConfigSchema. */
  browserEngine: browserEngineConfigSchema.optional(),
  browserProfiles: browserProfilesSchema.optional(),
  instances: instanceConfigMapSchema.optional(),
  /** #4426: built-in engines a person removed as accounts (DELETE
   * /api/instances/:id): instanceConfigs never adds them back. */
  removedInstances: z.array(z.string().max(200)).max(200).optional(),
  /** User-configured MCP servers, mounted into every capable engine. Kept
   * loosely typed HERE on purpose: parseStoredConfig throws away the whole
   * file on a schema error, and one bad server entry must degrade to a
   * skipped entry (customMcpServers), never to a vanished config. */
  mcpServers: z.record(z.string(), z.unknown()).optional(),
  /** Connectors the engines bring with a person's own account
   * (server/harness-connectors.ts). Retired: they are always on and nothing
   * reads this block any more. It stays in the schema only so a config that
   * still holds `claudeAi: false` keeps loading (the value is ignored). */
  harnessConnectors: z.object({ claudeAi: z.boolean().optional() }).strict().optional(),
});
export const storedAppConfigSchema = appConfigSchema.extend(helperStoredShape).extend({
  browserProfiles: storedBrowserProfilesSchema.optional(),
  /** Read loosely, like mcpServers: a hand-edited provider key that isn't
   * text is dropped here, and a bad name or key later
   * (openCodeProviderKeys), never the whole file. */
  opencodeGo: z.object({
    apiKey: optionalText,
    providerKeys: z.record(z.string(), z.unknown()).catch({})
      .transform((keys) => Object.fromEntries(Object.entries(keys).filter((entry): entry is [string, string] => typeof entry[1] === "string")))
      .optional(),
  }).optional(),
});
export const appConfigPatchSchema = appConfigSchema.omit({ instances: true, removedInstances: true, mcpServers: true, harnessConnectors: true, cliStartup: true, customDomain: true, identityMigratedAt: true, privateThreadsMigratedAt: true, invites: true, mail: true })
  .extend({ threads: threadsPatchSchema.optional() });
export const jsonObjectSchema = z.record(z.string(), z.json());

export interface AppConfig extends HelperConfig {
  customDomain?: string;
  signIn?: { admins?: string[]; members?: string[] };

  /** Organization server settings (slice 3); see appConfigSchema. */
  organization?: {
    interimAttach?: { since: number; days: number };
    allowFullAccess?: boolean;
    memberEnvironmentAutonomy?: boolean;
    confidentialThreadsByDefault?: boolean;
    memberAutoApproval?: boolean;
    allowVaultExport?: boolean;
    /** #2193: org kill switch for the per-person Grok bridge. */
    allowGrokBridge?: boolean;
    memberAutoResetAt?: number;
    pluginMarketplaces?: { mode: "any" } | { mode: "list"; allow: string[] };
    githubClientId?: string;
    allowedEngines?: string[];
    /** 2026-11-25: catalog engines hidden from the organization. */
    hiddenEngines?: string[];
    /** 2026-10-30: own subscriptions and keys run engines outside the list. */
    ownAccountsOutsideList?: boolean;
    /** #5180: personal API keys. Absent means on. */
    personalKeys?: boolean;
    /** 2026-10-30: models the organization turned off (`<engine>/<model>`). */
    disabledModels?: string[];
    /** #1098: folders of the server's disk an admin opened to members as
     * working folders, by principal id or `*` (server/people/member-folders.ts). */
    memberFolders?: Record<string, string[]>;
    /** #1940: days before a pending approval leaves the inbox (0 = never).
     * Absent follows SAGAX_PENDING_APPROVAL_EXPIRE_DAYS, then 7. A person
     * may override in their own settings. */
    pendingApprovalExpireDays?: number;
  };
  /** When stored person references became principal ids (server/people/identity-migration.ts). */
  identityMigratedAt?: number;
  /** When every bot thread got its owner (server/threads/thread-privacy.ts). */
  privateThreadsMigratedAt?: number;
  invites?: Array<{
    token: string;
    email: string;
    createdAt: number;
    expiresAt: number;
    usedAt?: number;
    revokedAt?: number;
  }>;
  mail?: MailSettings;
  /** CLI mirror of `newBotDefaults.profile.modelSelection`. The template wins:
   * saving defaults writes this field, and a CLI write of this field copies
   * into the template when one is already stored. */
  defaultModelSelection?: ModelSelection;
  /** Off by default; one backup attempt only before any work starts. */
  automaticRecovery?: { enabled: boolean; backup?: ModelSelection };
  /** Keep idle Claude threads' prompt cache warm; on by default. */
  cacheKeepWarm?: { enabled: boolean; windowMinutes?: number };
  /** UI creation template. Saving it never mutates a bot or grants access.
   * Its model selection effort is the only new-bot effort. */
  newBotDefaults?: NewBotDefaults;
  cliStartup?: {
    access: "local" | "tunnel" | "tailscale" | "public-url";
    publicUrl?: string;
    phone?: "ios" | "android";
  };
  mcpServers?: Record<string, unknown>;
  /** See appConfigSchema.harnessConnectors. */
  harnessConnectors?: { claudeAi?: boolean };
  language?: string;
  xai?: { key?: string; url?: string };
  mistral?: { key?: string };
  cerebras?: { key?: string };
  groq?: { key?: string; url?: string };
  meta?: { key?: string; url?: string };
  /** DeepSeek API key for the DeepSeek Harness engine (`dsh`). */
  deepseek?: { key?: string };
  /** `everyClaudeBot`: the key runs every Claude bot instead of its login.
   * Unset means true, which is how a key behaved before it had its own
   * `claudeApi` instance; a key first saved from Settings sets false.
   * Legacy marker only; never changes credential routing once on claudeApi. */
  anthropic?: { key?: string; url?: string; everyClaudeBot?: boolean };
  openai?: { key?: string };
  openrouter?: { key?: string };
  budgets?: { monthlyUsd?: number; warnAtPercent?: number };
  decisions?: { retentionDays?: number };
  billing?: { currency?: string; prices?: Record<string, { inputPerMillion: number; outputPerMillion: number; cachedInputPerMillion?: number }> };
  openaiCompat?: { key?: string; url?: string; model?: string; provider?: string };
  /** 2026-10-30: each named OpenAI-compatible server's key, by instance id. */
  openaiCompatServers?: Record<string, { key?: string; ownerPrincipalId?: string }>;
  /** 2026-10-30: a solo server's own model switches (`<engine>/<model>` off). */
  disabledModels?: string[];
  /** #2050: a solo server's starred models (`<engine>/<model>`). */
  favoriteModels?: string[];
  /** #4329 lot 5: a solo server's default engine per provider. */
  harnessByProvider?: Record<string, string>;
  /** #4417: a solo server's default context size per provider. */
  contextByProvider?: Record<string, number>;
  /** #5014: a solo server's account strategy per provider. */
  accountSwitchByProvider?: Record<string, { strategy: "high-water" | "most-free" | "fill-up"; threshold: number }>;
  /** A solo server's person: learned routing among their accounts. Off until set. */
  learnedRouting?: boolean;
  summaryModel?: import("../shared/mode-models.ts").SummaryChoice | null;
  /** M-20261125-074: a solo server's person's own modes (shared/mode-models.ts). */
  modeModels?: import("../shared/mode-models.ts").ModeModels;
  /** Persisted under the historical config key "box" (ascii.dev renamed Box to Boat). */
  box?: { token?: string };
  /** A named host from the user's SSH config. Authentication stays with SSH. */
  vps?: { sshAlias?: string };
  /** Shell resources offered in the in-chat terminal (credentials stay with SSH). */
  terminalShell?: {
    unraidSshAlias?: string;
    hosts?: Array<{ id: string; label: string; hostLabel?: string; alias: string; provider?: string }>;
  };
  opencodeGo?: { apiKey?: string; providerKeys?: Record<string, string> };
  tts?: { key?: string; fishKey?: string; xaiKey?: string; voice?: string; provider?: "elevenlabs" | "fish" | "system" | "chatterbox" | "xai"; baseUrl?: string; model?: string; fishModel?: FishTtsModel };
  /** The decision model; see the schema above and server/decider. */
  decider?: { enabled?: boolean; provider?: "jev" | "local" | "off"; source?: { id: string; model: string; endpoint?: string }; key?: string; baseUrl?: string; jobs?: { roomRouting?: boolean; taskClass?: boolean } };
  imageGen?: ImageGenerationConfig;
  live?: { voice?: string; readTypedReplies?: boolean; idleMinutes?: number };
  profile?: { name?: string; email?: string; aboutMe?: string; avatarUrl?: string };
  rooms?: { turnTimeoutMinutes?: number; automaticReplies?: number };
  mcp?: { callTimeoutMinutes?: number };
  threads?: { maxConcurrentPerBot: number; maxGlobalTurns?: number; maxParallelPerPerson?: number; eventLogMaxBytes?: number; eventLogRetentionDays?: number };
  context?: { rebuildBytes?: number; compactAt?: number; autoCompact?: boolean; autoCompactOffBots?: string[]; roomCompactAt?: number; staleSessionHours?: number; staleSessionBytes?: number; staleSessionColdMinutes?: number };
  loopDetector?: LoopDetectorConfig;
  loopGuard?: LoopGuardConfig;
  turnBudget?: TurnBudgetConfig;
  memory?: { captureQuietMs?: number; tidyHour?: number; semanticRecall?: boolean; embeddingsUrl?: string; embeddingsModel?: string };
  routines?: { newPaused?: boolean };
  /** Shared preserves the historical singleton. Per-bot gives every bot a
   * separate container, durable workspace, viewer and lease. Pool runs N
   * seats shared by all conversations, with per-thread affinity (#1654). */
  localVm?: { mode?: "shared" | "per-bot" | "pool"; maxInstances?: number; idleTimeoutMinutes?: number; memoryGb?: number; cpus?: number };
  /** Opt-in product experiments. Every flag defaults to disabled. */
  features?: FeatureConfig;
  /** First-run progress; see onboardingConfigSchema. */
  onboarding?: { completedAt?: string; version?: number; reelSeen?: boolean; hintsSeen?: string[]; launchMode?: "solo" | "server"; firstTurnAt?: string };
  /** Named browser sessions any bot can be pointed at. */
  browserProfiles?: BrowserProfile[];
  /** CDP target of a Chrome the operator already has running (a bare port,
   * e.g. "9333", or an http(s)/ws(s) URL). Browser profiles set to My Chrome
   * attach to it instead of looking for the person's Chrome (#1396). */
  browserEngine?: { attachCdpUrl?: string; egress?: BrowserEgressConfig; idleTimeoutMinutes?: number };
  instances?: InstanceConfigMap;
  /** #4426: built-in engines removed as accounts, never added back to the fleet. */
  removedInstances?: string[];
}
export type BrowserProfile = z.output<typeof browserProfileSchema> & {
  /** Exact durable Electron partition inherited from #567. Internal and
   * immutable; omit from PATCH/config UI payloads. Absent means `id`. */
  partitionId?: string;
};
export type ConfigPatch = z.output<typeof appConfigPatchSchema>;
