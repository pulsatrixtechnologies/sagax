// Bundled skill catalog. Skills remain isolated resources so adding or
// disabling one does not require changing a provider driver. A future Skills
// UI can use the same manifests; today enabled built-ins are selected by their
// declared trigger terms and mounted capabilities.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { cpSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { z } from "zod";

import { writeFileAtomic } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";
import { installationCapabilityBridge, type InstallationCapabilityBridge } from "../capabilities/installation-capability-bridge.ts";
import { entryExistsWithoutFollowing, githubSkillOriginSchema, skillFolderDigest, skillFolderRecordSchema, writeSkillFolder } from "./skill-folder.ts";
import type { GitHubSkillOrigin } from "../../shared/skill-import.ts";
import { manualSkill, isSkillName, parseSkillMd, SKILL_FILE_MAX_BYTES, SKILL_VERSION_MAX } from "../../shared/skill-md.ts";
import type { SkillPackageStamp } from "./skill-package-stamp.ts";
import { beginSkillRename, endSkillRenames, pendingSkillRenames, type SkillRename } from "./skill-rename-pending.ts";

export interface SkillManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  defaultEnabled: boolean;
  triggerTerms: string[];
  requiredCapabilities: string[];
}

export interface BundledSkill {
  manifest: SkillManifest;
  instructions: string;
  directory: string;
}

const SAFE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function strings(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === "string" && item.trim())
    ? value.map((item) => item.trim())
    : null;
}

export function parseSkillManifest(value: unknown, directory: string): SkillManifest {
  if (!value || typeof value !== "object") throw new Error(`${directory}/manifest.json is invalid`);
  const raw = value as Record<string, unknown>;
  const id = typeof raw.id === "string" ? raw.id : "";
  const triggerTerms = strings(raw.triggerTerms);
  const requiredCapabilities = strings(raw.requiredCapabilities);
  if (!SAFE_ID.test(id) || id !== basename(directory)) throw new Error(`${directory}/manifest.json has an invalid id`);
  if (typeof raw.name !== "string" || !raw.name.trim()) throw new Error(`${directory}/manifest.json has no name`);
  if (typeof raw.version !== "string" || !/^\d+\.\d+\.\d+$/.test(raw.version)) throw new Error(`${directory}/manifest.json has an invalid version`);
  if (typeof raw.description !== "string" || !raw.description.trim()) throw new Error(`${directory}/manifest.json has no description`);
  if (typeof raw.defaultEnabled !== "boolean") throw new Error(`${directory}/manifest.json has no defaultEnabled flag`);
  if (!triggerTerms?.length) throw new Error(`${directory}/manifest.json has no trigger terms`);
  if (!requiredCapabilities) throw new Error(`${directory}/manifest.json has invalid capabilities`);
  return {
    id,
    name: raw.name.trim(),
    version: raw.version,
    description: raw.description.trim(),
    defaultEnabled: raw.defaultEnabled,
    triggerTerms,
    requiredCapabilities,
  };
}

function loadSkillDirectory(directory: string): BundledSkill | null {
  const manifestPath = join(directory, "manifest.json");
  const skillPath = join(directory, "SKILL.md");
  if (!existsSync(manifestPath) || !existsSync(skillPath)) return null;
  const manifest = parseSkillManifest(JSON.parse(readFileSync(manifestPath, "utf8")), directory);
  const instructions = readFileSync(skillPath, "utf8").trim();
  if (!instructions.startsWith("---")) throw new Error(`${skillPath} has no skill frontmatter`);
  return { manifest, instructions, directory };
}

export function loadBundledSkills(root = process.env.SAGAX_SKILLS_DIR || join(process.cwd(), "skills")): BundledSkill[] {
  if (!existsSync(root)) return [];
  const skills: BundledSkill[] = [];
  for (const name of readdirSync(root).sort()) {
    const directory = join(root, name);
    const skill = loadSkillDirectory(directory);
    if (skill) skills.push(skill);
  }
  return skills;
}

/** User skills are hot-loaded on each turn so a skill that was just enabled
 * or hand-authored works without restarting the desktop app. One broken
 * folder is isolated instead of taking down every bot turn. */
export function loadUserSkills(root: string): BundledSkill[] {
  if (!existsSync(root)) return [];
  let names: string[];
  try {
    names = readdirSync(root).sort();
  } catch {
    return [];
  }
  const skills: BundledSkill[] = [];
  for (const name of names) {
    try {
      const skill = loadSkillDirectory(join(root, name));
      if (skill) skills.push(skill);
    } catch {
      // Skills the app writes are validated first, but people are free to
      // hand-edit the folders later. A malformed edit disables only itself.
    }
  }
  return skills;
}

export function mergeSkills(bundled: readonly BundledSkill[], user: readonly BundledSkill[]): BundledSkill[] {
  const byId = new Map(bundled.map((skill) => [skill.manifest.id, skill]));
  for (const skill of user) {
    if (!byId.has(skill.manifest.id)) byId.set(skill.manifest.id, skill);
  }
  return [...byId.values()];
}

/** A trigger term as a whole word: "adb" inside a UUID is not a request
 * for the phone (it mounted the phone server at random and relaunched a
 * pre-warmed engine, perf round 3). */
function mentionsTerm(haystack: string, term: string): boolean {
  const word = /[\p{L}\p{N}_]/u;
  for (let at = haystack.indexOf(term); at !== -1 && term; at = haystack.indexOf(term, at + 1)) {
    const before = at === 0 ? "" : haystack[at - 1]!;
    const after = haystack[at + term.length] ?? "";
    if ((!word.test(term[0]!) || !word.test(before)) && (!word.test(term[term.length - 1]!) || !word.test(after))) return true;
  }
  return false;
}

export function selectBundledSkills(
  text: string,
  capabilities: Iterable<string>,
  skills: readonly BundledSkill[],
): BundledSkill[] {
  const haystack = text.toLowerCase();
  const available = new Set(capabilities);
  return skills.filter(({ manifest }) =>
    manifest.defaultEnabled &&
    manifest.requiredCapabilities.every((capability) => available.has(capability)) &&
    manifest.triggerTerms.some((term) => mentionsTerm(haystack, term.toLowerCase())),
  );
}

export function renderSkillInstructions(
  selected: readonly BundledSkill[],
  { includeRoot = false }: { includeRoot?: boolean } = {},
): string {
  if (!selected.length) return "";
  return selected.map(({ manifest, instructions, directory }) =>
    `\n\n<openmaus-skill id=${JSON.stringify(manifest.id)} version=${JSON.stringify(manifest.version)}${includeRoot ? ` root=${JSON.stringify(directory)}` : ""}>\n${instructions}\n</openmaus-skill>`,
  ).join("");
}

// ---------------------------------------------------------------------------
// Skills library (features.skillsLibrary, skills lane S1)
//
// One shared store at the data dir. Bots reference library skills through an
// assignment list on their bot record instead of private per-workspace
// copies; per-bot copies migrate in by sha256 dedup with the originals
// archived (never deleted). While the feature flag is off, nothing here is
// reachable from any surface and per-bot behavior stays byte-identical.
// ---------------------------------------------------------------------------

export type LibraryReviewState = "approved" | "disabled";

export interface SkillLibraryEntry {
  template?: boolean;
  links?: { mode: "only" | "except"; bots: string[] };
  name: string;
  description: string;
  source: string;
  sha256: string;
  importedAt: string;
  reviewState: LibraryReviewState;
  /** The skill's own version (`metadata.version` or a top-level `version`), shown in the Plugins list. */
  version?: string;
  license?: string;
  compatibility?: string;
  /** Browsing tags parsed from frontmatter at install time. */
  tags?: string[];
  warnings: string[];
  skippedFiles: string[];
  /** Organization installs only: the stamp that put this skill in the
   * library, mapped from the per-bot manifest on migration. Never exposed
   * to agents or clients. */
  package?: SkillPackageStamp;
  /** The files beside SKILL.md and skillFolderDigest over them; absent for a skill that is SKILL.md alone. */
  files?: string[];
  filesSha256?: string;
  github?: GitHubSkillOrigin;
}

/** A library skill projected the way per-bot `SkillListing` reads, so
 * assignment resolution composes the two without adapters. */
export interface LibrarySkillListing {
  disableModelInvocation?: true;
  template?: boolean;
  name: string;
  description: string;
  enabled: boolean;
  editable: false;
  source: string;
  sha256: string;
  importedAt: string;
  /** Package release when the skill comes from one, else the skill's own version. */
  version?: string;
  license?: string;
  compatibility?: string;
  tags: string[];
  warnings: string[];
  skippedFiles: string[];
  files?: string[];
  github?: GitHubSkillOrigin;
}

const skillLibraryEntrySchema = z.object({
  template: z.boolean().optional(),
  links: z.object({ mode: z.enum(["only", "except"]), bots: z.array(z.string()) }).optional(),
  name: z.string(),
  description: z.string(),
  source: z.string(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  importedAt: z.string(),
  reviewState: z.enum(["approved", "disabled"]),
  version: z.string().min(1).max(SKILL_VERSION_MAX).optional(),
  license: z.string().optional(),
  compatibility: z.string().optional(),
  tags: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,23}$/)).max(8).optional(),
  warnings: z.array(z.string()),
  skippedFiles: z.array(z.string()),
  package: z.object({
    installId: z.string().regex(/^[a-f0-9]{32}$/),
    key: z.string().min(1).max(64),
    release: z.string().min(1).max(40),
    r: z.string().regex(/^[a-f0-9]{64}$/),
    w: z.string().regex(/^[a-f0-9]{64}$/),
    via: z.literal("preset").optional(),
  }).optional(),
  ...skillFolderRecordSchema,
  github: githubSkillOriginSchema.optional(),
});
const skillLibraryIndexSchema = z.record(z.string(), skillLibraryEntrySchema);

/** Whether a value is a valid library index entry: one invalid entry makes
 * the whole index unreadable, so a recovery adopts only entries that pass. */
export function isSkillLibraryEntry(value: unknown): value is SkillLibraryEntry {
  return skillLibraryEntrySchema.safeParse(value).success;
}

/** Every library write emits here so later skills-lane consumers can drop
 * caches without polling. The payload names what changed. */
export const skillLibraryEvents = new EventEmitter();

export function skillsLibraryRoot(dataDir: string = DATA_DIR): string {
  return join(dataDir, "skills-library");
}

function libraryIndexPath(root: string): string {
  return join(root, "index.json");
}

export function librarySkillDirectory(root: string, name: string): string {
  return join(root, "skills", name);
}

/** The path agents are told to read for an assigned library skill. */
export function librarySkillFilePath(name: string, root: string = skillsLibraryRoot()): string {
  return join(root, "skills", name, "SKILL.md");
}

/** Where a migrated per-bot copy is preserved. Archives are write-once:
 * migration never deletes the original bytes, it moves them here. */
export function libraryArchiveDirectory(root: string, botId: string, name: string): string {
  return join(root, "archive", botId, name);
}

type SkillLibraryIndexRead =
  | { index: Record<string, SkillLibraryEntry> }
  | { error: string };

/** Lot 5 moved the organization's library index (skills-library/index.json)
 * into the sealed installation store. Only that root reads and writes it
 * there. Every other root is a person's Me library
 * (principals/<pid>/capability-skills, server/skills/personal-skills.ts) and keeps
 * its own index.json under the person's directory: one person's skills
 * never reach the installation index or another person's. */
function installationLibraryBridge(root: string): InstallationCapabilityBridge | null {
  const bridge = installationCapabilityBridge();
  if (!bridge || resolve(root) !== resolve(skillsLibraryRoot())) return null;
  return bridge.hasMigrated("skills-library-index") ? bridge : null;
}

/** A missing index is a legitimate empty library; an index that exists but
 * cannot be read or validated is not, and writers must refuse rather than
 * replace it and strand every stored skill. */
function readSkillLibraryIndexState(root: string): SkillLibraryIndexRead {
  const bridge = installationLibraryBridge(root);
  if (bridge) {
    try {
      const result = skillLibraryIndexSchema.safeParse(bridge.read().skillsLibrary);
      return result.success
        ? { index: result.data }
        : { error: "the skills library index is invalid" };
    } catch {
      return { error: "the skills library index could not be read" };
    }
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(libraryIndexPath(root), "utf8"));
    const result = skillLibraryIndexSchema.safeParse(parsed);
    return result.success
      ? { index: result.data }
      : { error: "the skills library index is invalid" };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { index: {} };
    return { error: "the skills library index could not be read" };
  }
}

export function readSkillLibraryIndex(root: string = skillsLibraryRoot()): Record<string, SkillLibraryEntry> {
  const result = readSkillLibraryIndexState(root);
  return "error" in result ? {} : result.index;
}

function writeSkillLibraryIndex(root: string, index: Record<string, SkillLibraryEntry>): void {
  const bridge = installationLibraryBridge(root);
  if (bridge) {
    bridge.patch((document) => {
      document.skillsLibrary = index;
    });
    return;
  }
  mkdirSync(root, { recursive: true, mode: 0o700 });
  writeFileAtomic(libraryIndexPath(root), `${JSON.stringify(index, null, 2)}\n`, { mode: 0o600 });
}

export function setPersonalLink(root: string, name: string, change: { bot: string; attach: boolean } | "all") {
  const state = readSkillLibraryIndexState(root);
  if ("error" in state) return state;
  const entry = state.index[name];
  if (!entry || !libraryContentMatches(root, entry)) {
    return { error: change !== "all" && change.attach
      ? "Cannot attach this skill because its library files are missing or have changed."
      : "Missing or changed library skill." };
  }
  if (change === "all") {
    delete entry.links;
  } else {
    const links = entry.links ?? { mode: "except", bots: [] };
    const bots = new Set(links.bots);
    if ((links.mode === "only") === change.attach) bots.add(change.bot);
    else bots.delete(change.bot);
    entry.links = { mode: links.mode, bots: [...bots].sort() };
  }
  writeSkillLibraryIndex(root, state.index);
  skillLibraryEvents.emit("invalidate", { kind: "review-state", name });
  return { ok: true };
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function libraryContentMatches(root: string, entry: SkillLibraryEntry, flags?: { disableModelInvocation?: true }): boolean {
  try {
    const file = join(librarySkillDirectory(root, entry.name), "SKILL.md");
    const text = readFileSync(file, "utf8");
    if (sha256Hex(text) !== entry.sha256) return false;
    if (flags && manualSkill(text)) flags.disableModelInvocation = true;
    return !entry.filesSha256 || skillFolderDigest(librarySkillDirectory(root, entry.name), entry.files ?? []) === entry.filesSha256;
  } catch {
    return false;
  }
}

function librarySkillListing(root: string, entry: SkillLibraryEntry): LibrarySkillListing {
  const flags: Pick<LibrarySkillListing, "disableModelInvocation"> = {};
  const intact = libraryContentMatches(root, entry, flags);
  return {
    ...flags,
    name: entry.name,
    description: entry.description,
    enabled: entry.reviewState === "approved" && intact,
    editable: false,
    source: entry.source,
    sha256: entry.sha256,
    importedAt: entry.importedAt,
    ...(entry.package?.release || entry.version ? { version: entry.package?.release ?? entry.version } : {}),
    ...(entry.template ? { template: true } : {}),
    ...(entry.license ? { license: entry.license } : {}),
    ...(entry.compatibility ? { compatibility: entry.compatibility } : {}),
    tags: entry.tags ?? [],
    warnings: intact
      ? entry.warnings
      : [...entry.warnings, "stored skill files changed after review — enablement is blocked"],
    skippedFiles: entry.skippedFiles,
    ...(entry.files ? { files: entry.files } : {}),
    ...(entry.github ? { github: entry.github } : {}),
  };
}

export function listLibrarySkills(root: string = skillsLibraryRoot()): LibrarySkillListing[] {
  return Object.values(readSkillLibraryIndex(root))
    .map((entry) => librarySkillListing(root, entry))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Put a skill in the library. Installing the same name with the same
 * SKILL.md bytes is idempotent (the existing entry wins); the same name
 * with different bytes is refused, mirroring the per-bot import rule.
 * Every failure returns `{ error }` — callers fall back. */
type LibrarySkillInstallInput = {
  template?: boolean;
  links?: SkillLibraryEntry["links"];
  name: string;
  description?: string;
  instructions: string;
  source: string;
  license?: string;
  compatibility?: string;
  tags?: string[];
  warnings?: string[];
  reviewState?: LibraryReviewState;
  package?: SkillPackageStamp;
  /** The files beside SKILL.md, from prepareSkillFolder; with them the skill is stored and checked as a whole folder. */
  files?: ReadonlyArray<{ path: string; content: string | Uint8Array; executable?: boolean }>;
  skippedFiles?: string[];
  github?: GitHubSkillOrigin;
  root?: string;
};

/** One skill into an index already read: its bytes are stored, the entry is
 * put in `index` (the caller writes the index, the commit point). `existing`
 * is the same skill already there, unchanged. */
function addLibrarySkillToIndex(root: string, index: Record<string, SkillLibraryEntry>, input: LibrarySkillInstallInput): { entry: SkillLibraryEntry; existing: boolean } | { error: string } {
  if (!isSkillName(input.name)) return { error: "invalid skill name" };
  if (Buffer.byteLength(input.instructions, "utf8") > SKILL_FILE_MAX_BYTES) {
    return { error: `SKILL.md is larger than ${SKILL_FILE_MAX_BYTES / 1024}KB` };
  }
  const parsed = parseSkillMd(input.instructions);
  if ("error" in parsed) return parsed;
  if (parsed.name !== input.name) return { error: `the skill is named "${parsed.name}", not "${input.name}"` };
  const sha256 = sha256Hex(input.instructions);
  const existing = index[input.name];
  if (existing) {
    if (existing.sha256 === sha256) return { entry: existing, existing: true };
    return { error: `a skill named "${input.name}" is already in the library — choose a different name` };
  }
  // Callers such as the library migration do not pass tags; frontmatter
  // tags parsed from the instructions are the source of record then.
  const tags = input.tags?.length ? input.tags : parsed.tags;
  const entry: SkillLibraryEntry = {
    name: input.name,
    description: input.description?.trim() || parsed.description,
    source: input.source,
    sha256,
    importedAt: new Date().toISOString(),
    reviewState: input.reviewState ?? "disabled",
    ...(parsed.version ? { version: parsed.version } : {}),
    ...(input.template ? { template: true } : {}),
    ...(input.links ? { links: input.links } : {}),
    ...(input.license ? { license: input.license } : {}),
    ...(input.compatibility ? { compatibility: input.compatibility } : {}),
    ...(tags?.length ? { tags } : {}),
    warnings: input.warnings ?? [],
    skippedFiles: input.skippedFiles ?? [],
    ...(input.package ? { package: { ...input.package } } : {}),
    ...(input.github ? { github: input.github } : {}),
  };
  // Bytes first, index second: the index is the commit point, so a crash
  // between the two leaves unreferenced bytes, never a dangling entry.
  if (input.files?.length) {
    const stored = storeLibraryFolder(root, input.name, input.instructions, input.files);
    if ("error" in stored) return stored;
    entry.files = input.files.map((file) => file.path);
    entry.filesSha256 = stored.filesSha256;
  } else {
    mkdirSync(librarySkillDirectory(root, input.name), { recursive: true, mode: 0o700 });
    writeFileAtomic(join(librarySkillDirectory(root, input.name), "SKILL.md"), input.instructions, { mode: 0o600 });
  }
  index[input.name] = entry;
  return { entry, existing: false };
}

export function installLibrarySkill(input: LibrarySkillInstallInput): LibrarySkillListing | { error: string } {
  const root = input.root ?? skillsLibraryRoot();
  const indexRead = readSkillLibraryIndexState(root);
  if ("error" in indexRead) return indexRead;
  const added = addLibrarySkillToIndex(root, indexRead.index, input);
  if ("error" in added) return added;
  if (!added.existing) {
    writeSkillLibraryIndex(root, indexRead.index);
    skillLibraryEvents.emit("invalidate", { kind: "install", name: input.name });
  }
  return librarySkillListing(root, added.entry);
}

/** How long one slice may hold the loop before it is given back. */
const SKILL_SLICE_MS = 15;
const yieldToLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Many skills of one plugin without holding the loop: the index is read and
 * written once per slice (about SKILL_SLICE_MS of work, not once per skill,
 * which grew with the library), and the loop is given back between slices,
 * so a plugin of hundreds of skills never freezes the server and another
 * install running at the same time interleaves between slices. Each result
 * is the skill's name or its error. */
export async function installLibrarySkills(inputs: readonly LibrarySkillInstallInput[]): Promise<Array<{ name: string } | { name: string; error: string }>> {
  const results: Array<{ name: string } | { name: string; error: string }> = [];
  let next = 0;
  while (next < inputs.length) {
    // read-modify-write of a slice runs without an await: one writer at a time
    const started = performance.now();
    const roots = new Map<string, Record<string, SkillLibraryEntry>>();
    const added: string[] = [];
    do {
      const input = inputs[next++]!;
      const root = input.root ?? skillsLibraryRoot();
      let index = roots.get(root);
      if (!index) {
        const read = readSkillLibraryIndexState(root);
        if ("error" in read) {
          results.push({ name: input.name, error: read.error });
          continue;
        }
        index = read.index;
        roots.set(root, index);
      }
      const done = addLibrarySkillToIndex(root, index, input);
      if ("error" in done) results.push({ name: input.name, error: done.error });
      else {
        results.push({ name: input.name });
        if (!done.existing) added.push(input.name);
      }
    } while (next < inputs.length && performance.now() - started < SKILL_SLICE_MS);
    if (added.length) for (const [root, index] of roots) writeSkillLibraryIndex(root, index);
    for (const name of added) skillLibraryEvents.emit("invalidate", { kind: "install", name });
    if (next < inputs.length) await yieldToLoop();
  }
  return results;
}

/** Written beside the library and renamed into place; bytes a crash left under the name, which no entry names, are set aside. */
function storeLibraryFolder(
  root: string,
  name: string,
  skillMd: string,
  files: NonNullable<Parameters<typeof installLibrarySkill>[0]["files"]>,
): { filesSha256: string } | { error: string } {
  const directory = librarySkillDirectory(root, name);
  const staged = join(root, "skills", `.install-${name}-${randomUUID()}`);
  try {
    mkdirSync(join(root, "skills"), { recursive: true, mode: 0o700 });
    writeSkillFolder(staged, skillMd, files);
    const filesSha256 = skillFolderDigest(staged, files.map((file) => file.path), { remember: false });
    if (!filesSha256) throw new Error("the stored skill folder could not be read back");
    if (entryExistsWithoutFollowing(directory)) {
      mkdirSync(join(root, "archive", "unreferenced"), { recursive: true, mode: 0o700 });
      renameSync(directory, join(root, "archive", "unreferenced", `${name}.${randomUUID()}`));
    }
    renameSync(staged, directory);
    return { filesSha256 };
  } catch (error) {
    rmSync(staged, { recursive: true, force: true });
    return { error: `the skill could not be stored: ${error instanceof Error ? error.message : String(error)}` };
  }
}

export function readLibrarySkillFile(name: string, root: string = skillsLibraryRoot()): string | null {
  if (!isSkillName(name)) return null;
  const entry = readSkillLibraryIndex(root)[name];
  if (!entry) return null;
  try {
    const text = readFileSync(join(librarySkillDirectory(root, name), "SKILL.md"), "utf8");
    return sha256Hex(text) === entry.sha256 ? text : null;
  } catch {
    return null;
  }
}

export function setLibrarySkillReviewState(
  name: string,
  reviewState: LibraryReviewState,
  root: string = skillsLibraryRoot(),
): LibrarySkillListing | { error: string } {
  if (!isSkillName(name)) return { error: "invalid skill name" };
  const index = readSkillLibraryIndex(root);
  const entry = index[name];
  if (!entry) return { error: `no library skill named "${name}"` };
  if (reviewState === "approved" && !libraryContentMatches(root, entry)) {
    return { error: "stored skill files changed after review — the library entry cannot be approved" };
  }
  entry.reviewState = reviewState;
  writeSkillLibraryIndex(root, index);
  skillLibraryEvents.emit("invalidate", { kind: "review-state", name });
  return librarySkillListing(root, entry);
}

/** Remove a library skill that came from `source` (a marketplace plugin
 * being uninstalled). A skill of the same name from anywhere else is kept. */
export function removeLibrarySkillFrom(
  name: string,
  source: string,
  root: string = skillsLibraryRoot(),
): { removed: boolean } | { error: string } {
  if (!isSkillName(name)) return { error: "invalid skill name" };
  const indexRead = readSkillLibraryIndexState(root);
  if ("error" in indexRead) return indexRead;
  const entry = indexRead.index[name];
  if (!entry || entry.source !== source) return { removed: false };
  delete indexRead.index[name];
  writeSkillLibraryIndex(root, indexRead.index);
  rmSync(librarySkillDirectory(root, name), { recursive: true, force: true });
  skillLibraryEvents.emit("invalidate", { kind: "remove", name });
  return { removed: true };
}

/** A library skill the Plugins panel may not edit or delete: one an
 * organization package put there (its Admin publishes it; the organization
 * library withdraws it). */
export function librarySkillManagedByOrganization(name: string, root: string = skillsLibraryRoot()): boolean {
  return Boolean(readSkillLibraryIndex(root)[name]?.package);
}

/** Replace a library skill's SKILL.md (Plugins > Manage > a skill > Save),
 * renaming it when the text names another skill. The review state stays:
 * the person who edits it is the one who reviews it. A rename copies the
 * whole folder to the new name and notes itself (skill-rename-pending.ts);
 * whoever holds the links to the skill then moves them with
 * settleLibrarySkillRenames, at once or, after an interruption, the next
 * time the library is used. */
export function updateLibrarySkill(
  name: string,
  input: { text: string; warnings: string[] },
  root: string = skillsLibraryRoot(),
): { skill: LibrarySkillListing; renamedFrom?: string } | { error: string; status: number } {
  if (!isSkillName(name)) return { error: "invalid skill name", status: 400 };
  if (Buffer.byteLength(input.text, "utf8") > SKILL_FILE_MAX_BYTES) {
    return { error: `SKILL.md is larger than ${SKILL_FILE_MAX_BYTES / 1024}KB`, status: 413 };
  }
  const parsed = parseSkillMd(input.text);
  if ("error" in parsed) return { error: parsed.error, status: 400 };
  const indexRead = readSkillLibraryIndexState(root);
  if ("error" in indexRead) return { error: indexRead.error, status: 500 };
  const index = indexRead.index;
  const entry = index[name];
  if (!entry) return { error: `no library skill named "${name}"`, status: 404 };
  if (entry.package) return { error: "this skill comes from your organization's library and cannot be changed here", status: 409 };
  const renamed = parsed.name !== name;
  if (renamed && index[parsed.name]) return { error: `a skill named "${parsed.name}" is already in the library: choose a different name`, status: 409 };
  const next: SkillLibraryEntry = {
    ...entry,
    name: parsed.name,
    description: parsed.description,
    sha256: sha256Hex(input.text),
    ...(parsed.version ? { version: parsed.version } : {}),
    ...(parsed.license ? { license: parsed.license } : {}),
    ...(parsed.compatibility ? { compatibility: parsed.compatibility } : {}),
    ...(parsed.tags?.length ? { tags: parsed.tags } : {}),
    warnings: input.warnings,
  };
  if (!parsed.version) delete next.version;
  if (!parsed.license) delete next.license;
  if (!parsed.compatibility) delete next.compatibility;
  if (!parsed.tags?.length) delete next.tags;
  // Bytes first, index second (the index is the commit point).
  const directory = librarySkillDirectory(root, parsed.name);
  if (renamed) {
    beginSkillRename(root, { from: name, to: parsed.name });
    // Nothing in the index has the new name, so a folder already there is a leftover. The new one starts as a copy of
    // the whole folder: the files that came with the skill go with it, and the old name stays whole until the commit.
    rmSync(directory, { recursive: true, force: true });
    if (existsSync(librarySkillDirectory(root, name))) cpSync(librarySkillDirectory(root, name), directory, { recursive: true });
  }
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  writeFileAtomic(join(directory, "SKILL.md"), input.text, { mode: 0o600 });
  if (renamed) delete index[name];
  index[parsed.name] = next;
  writeSkillLibraryIndex(root, index);
  if (renamed) rmSync(librarySkillDirectory(root, name), { recursive: true, force: true });
  skillLibraryEvents.emit("invalidate", { kind: "update", name: parsed.name, ...(renamed ? { previous: name } : {}) });
  return { skill: librarySkillListing(root, next), ...(renamed ? { renamedFrom: name } : {}) };
}

/** Settles the renames the library noted and nobody finished: `moveLinks` moves whatever names the skill (the bots
 * assigned it, a person's references) from the old name to the new one, and must be safe to run twice. A rename the
 * index holds is finished (its old folder goes, its links move); one that stopped before the index took the new name is
 * undone (the copy goes, the links stay). The note is cleared only once every link has moved, so a failure here is
 * tried again. Returns the renames it finished. */
export function settleLibrarySkillRenames(moveLinks: (from: string, to: string) => void, root: string = skillsLibraryRoot()): SkillRename[] {
  const pending = pendingSkillRenames(root);
  if (!pending.length) return [];
  const indexRead = readSkillLibraryIndexState(root);
  if ("error" in indexRead) return [];
  const { index } = indexRead;
  const last = pending.at(-1)!;
  const lastCommitted = !index[last.from] && !!index[last.to];
  if (!lastCommitted && !index[last.to]) rmSync(librarySkillDirectory(root, last.to), { recursive: true, force: true });
  const finished = lastCommitted ? pending : pending.slice(0, -1);
  for (const rename of finished) {
    if (!index[rename.from]) rmSync(librarySkillDirectory(root, rename.from), { recursive: true, force: true });
    moveLinks(rename.from, rename.to);
  }
  endSkillRenames(root);
  return finished;
}

/** #4504: update a library skill (the person's own or the installation's)
 * with its folder read again from its source. Its review state and the bots
 * that reference it stay. The new folder is written beside the old one and
 * swapped in; the index is the commit point, so a failure before it keeps
 * the installed copy. */
export function replaceLibrarySkill(
  name: string,
  input: {
    instructions: string;
    source: string;
    warnings: string[];
    files?: ReadonlyArray<{ path: string; content: string | Uint8Array; executable?: boolean }>;
    skippedFiles?: string[];
    github?: GitHubSkillOrigin;
  },
  root: string = skillsLibraryRoot(),
): LibrarySkillListing | { error: string } {
  if (!isSkillName(name)) return { error: "invalid skill name" };
  if (Buffer.byteLength(input.instructions, "utf8") > SKILL_FILE_MAX_BYTES) return { error: `SKILL.md is larger than ${SKILL_FILE_MAX_BYTES / 1024}KB` };
  const parsed = parseSkillMd(input.instructions);
  if ("error" in parsed) return parsed;
  if (parsed.name !== name) return { error: `the source now names the skill "${parsed.name}", not "${name}"` };
  const indexRead = readSkillLibraryIndexState(root);
  if ("error" in indexRead) return indexRead;
  const entry = indexRead.index[name];
  if (!entry) return { error: `no library skill named "${name}"` };
  const next: SkillLibraryEntry = {
    ...entry,
    description: parsed.description,
    source: input.source,
    sha256: sha256Hex(input.instructions),
    importedAt: new Date().toISOString(),
    warnings: input.warnings,
    skippedFiles: input.skippedFiles ?? [],
    ...(input.github ? { github: input.github } : {}),
  };
  delete next.files;
  delete next.filesSha256;
  if (input.files?.length) {
    const stored = storeLibraryFolder(root, name, input.instructions, input.files);
    if ("error" in stored) return stored;
    next.files = input.files.map((file) => file.path);
    next.filesSha256 = stored.filesSha256;
  } else {
    try {
      writeFileAtomic(join(librarySkillDirectory(root, name), "SKILL.md"), input.instructions, { mode: 0o600 });
    } catch (error) {
      return { error: `the skill could not be stored: ${error instanceof Error ? error.message : String(error)}` };
    }
  }
  indexRead.index[name] = next;
  writeSkillLibraryIndex(root, indexRead.index);
  skillLibraryEvents.emit("invalidate", { kind: "update", name });
  return librarySkillListing(root, next);
}

/** Delete a library skill (Plugins > Manage > a skill > Delete Skill). One
 * an organization package put there is refused; the caller refuses one a
 * marketplace plugin still brings and unassigns it from bots. */
export function deleteLibrarySkill(
  name: string,
  root: string = skillsLibraryRoot(),
): { removed: true; source: string } | { error: string; status: number } {
  if (!isSkillName(name)) return { error: "invalid skill name", status: 400 };
  const indexRead = readSkillLibraryIndexState(root);
  if ("error" in indexRead) return { error: indexRead.error, status: 500 };
  const entry = indexRead.index[name];
  if (!entry) return { error: `no library skill named "${name}"`, status: 404 };
  if (entry.package) return { error: "this skill comes from your organization's library and cannot be deleted here", status: 409 };
  delete indexRead.index[name];
  writeSkillLibraryIndex(root, indexRead.index);
  rmSync(librarySkillDirectory(root, name), { recursive: true, force: true });
  skillLibraryEvents.emit("invalidate", { kind: "remove", name });
  return { removed: true, source: entry.source };
}
