// A bot's project folder follows it from one of the person's computers to
// another (#9624). The bot names one folder inside a lent folder; what is in
// it is saved on the server as the work goes, and put back on the computer the
// bot resumes on. Built on the copy between computers (#8508): every byte is
// read with its sha256 and written under it, through the same three file
// actions, so no new authority. Dependencies and build outputs never travel.
//
// Nothing is deleted, here or on a computer. When the folder changed on two
// computers since the last save, the most recent copy becomes the folder and
// the other one is written beside it with its date.
//
// On disk, per bot and per person:
//   project-folders/<botId>/<person hash>/state.json
//   project-folders/<botId>/<person hash>/blobs/<sha256>   (sealed at rest)
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import { DEPENDENCY_AND_BUILD_DIRS } from "../checkpoints.ts";
import { DATA_DIR } from "../config.ts";
import { readAtRestSync, registerAtRestRoot } from "../encryption/content-at-rest.ts";
import { bridgeRefusal, payload, readSource, writeVerified, type CopyComputerRequest } from "./copy-between-computers.ts";

export const PROJECT_FOLDERS_DIR = "project-folders";
/** What one read on a shared computer carries (electron/shared-computer-access.mjs). */
const READ_LIMIT = 256 * 1024;
/** Version control is skipped too: the computer refuses writes inside .git. */
const EXCLUDED_DIRS = new Set<string>([".git", ".hg", ".svn", ...DEPENDENCY_AND_BUILD_DIRS]);
/** Written by the system on its own: never a change of the project. */
const SYSTEM_FILES = new Set([".ds_store", "thumbs.db", "desktop.ini"]);
/** A kept copy inside a project that is a whole lent folder. */
const KEPT_COPY = "Other copy (";

registerAtRestRoot({
  id: PROJECT_FOLDERS_DIR,
  dir: join(DATA_DIR, PROJECT_FOLDERS_DIR),
  context: (relativePath) => `${PROJECT_FOLDERS_DIR}/${relativePath.split("/")[0]}`,
  files: function* () {
    const root = join(DATA_DIR, PROJECT_FOLDERS_DIR);
    const list = (dir: string) => { try { return readdirSync(dir); } catch { return []; } };
    for (const bot of list(root)) {
      for (const person of list(join(root, bot))) {
        for (const blob of list(join(root, bot, person, "blobs"))) {
          if (/^[a-f0-9]{64}$/.test(blob)) yield { path: join(root, bot, person, "blobs", blob), scope: { bot } };
        }
      }
    }
  },
});

export interface LentFolder { id: string; name: string; write: boolean }
export interface LentComputer { id: string; name: string; folders: LentFolder[] }

interface Entry { sha: string; size?: number; modified?: number }
type Files = Record<string, Entry>;
interface Binding {
  folderId: string;
  path: string;
  /** What this computer held when it was last brought in step. */
  base: Files;
  /** The file being written there, until it is known to have landed. */
  writing?: string;
  /** A two-copy case not finished yet. */
  aside?: { dir: string; winner: "saved" | "local"; done: boolean; /** This computer's files as they were kept. */ kept?: Record<string, string> };
  /** What the person must still be told, until a comparison completes. */
  tell?: string[];
  /** The turn that last brought this computer in step. */
  turn?: string;
}
interface State {
  /** The lent folder's name and the path inside it: how another computer's
   * copy of the same project is recognised. */
  name: string;
  path: string;
  files: Files;
  computers: Record<string, Binding>;
  last?: { id: string; name: string };
}

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const under = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const cleanPath = (path: string) => path.split("/").filter((part) => part && part !== ".").join("/");

export function projectFolderDir(dataDir: string, person: string, botId: string): string {
  return join(dataDir, PROJECT_FOLDERS_DIR, botId, sha256(Buffer.from(person.trim().toLowerCase())));
}

/** Whether the bot named a project folder for this person. */
export const hasProjectFolder = (dir: string): boolean => existsSync(join(dir, "state.json"));

/** A deleted bot's saved copies go with it. The computers' folders stay. */
export function removeProjectFolders(dataDir: string, botId: string): void {
  rmSync(join(dataDir, PROJECT_FOLDERS_DIR, botId), { recursive: true, force: true });
}

/** An erased account's saved copies go from every bot, set-aside ones too,
 * once any follow under way has ended. */
export async function removePersonProjectFolders(dataDir: string, person: string): Promise<void> {
  const root = join(dataDir, PROJECT_FOLDERS_DIR);
  for (const botId of existsSync(root) ? readdirSync(root) : []) {
    const dir = projectFolderDir(dataDir, person, botId);
    await withProjectFolder(dir, async () => {
      const own = basename(dir);
      for (const name of readdirSync(join(root, botId))) {
        if (name === own || name.startsWith(`${own}-`)) rmSync(join(root, botId, name), { recursive: true, force: true });
      }
    });
  }
}

const load = (dir: string): State | null =>
  existsSync(join(dir, "state.json")) ? JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as State : null;
const save = (dir: string, state: State) => {
  mkdirSync(dir, { recursive: true });
  writeFileAtomic(join(dir, "state.json"), JSON.stringify(state), { mode: 0o600 });
};
function putBlob(dir: string, sha: string, data: Buffer): void {
  const file = join(dir, "blobs", sha);
  if (existsSync(file)) return;
  mkdirSync(join(dir, "blobs"), { recursive: true });
  writeFileAtomic(file, data, { mode: 0o600 });
}
const blob = (dir: string, sha: string) => readAtRestSync(join(dir, "blobs", sha)).toString("base64");
function dropUnusedBlobs(dir: string, state: State): void {
  const used = new Set(Object.values(state.files).map((entry) => entry.sha));
  const blobs = join(dir, "blobs");
  if (!existsSync(blobs)) return;
  for (const name of readdirSync(blobs)) if (/^[a-f0-9]{64}$/.test(name) && !used.has(name)) rmSync(join(blobs, name), { force: true });
}

/** One action at a time per saved copy: two tool calls of a turn never race. */
const queues = new Map<string, Promise<unknown>>();
export function withProjectFolder<T>(dir: string, work: () => Promise<T>): Promise<T> {
  const next = (queues.get(dir) ?? Promise.resolve()).then(work, work);
  const settled = next.then(() => {}, () => {});
  queues.set(dir, settled);
  void settled.then(() => { if (queues.get(dir) === settled) queues.delete(dir); });
  return next;
}

/** The bot names the folder its project is in on one computer. On a new
 * computer a folder with the same name and path is the same project; another
 * one needs the bot to say which: the project's name to keep following it, or
 * "new". A different folder on a computer already following is a new project.
 * A new project's predecessor is set aside on the server, not erased. */
export function declareProjectFolder(dir: string, computer: LentComputer, folderId: string, path: string, project?: string): void {
  const folder = computer.folders.find((entry) => entry.id === folderId);
  if (!folder) throw new Error("This folder has not been shared with this server.");
  if (!folder.write) throw new Error("This folder is read-only, so a project cannot be restored into it.");
  const relative = cleanPath(path);
  if (/[\\:\0]/.test(relative) || relative.split("/").includes("..")) throw new Error("Use a relative path inside the shared folder");
  let state = load(dir);
  const bound = state?.computers[computer.id];
  const same = bound ? bound.folderId === folderId && bound.path === relative
    : !state || project === state.name || (folder.name === state.name && relative === state.path);
  if (state && !bound && !same && project !== "new") {
    throw new Error(`Your project is "${under(state.name, state.path)}". If this folder is that same project under another name, call project_folder again with name "${state.name}"; if it is a different project, with name "new".`);
  }
  if (state && (project === "new" || !same)) {
    renameSync(dir, `${dir}-${Date.now()}`);
    state = null;
  }
  state ??= { name: folder.name, path: relative, files: {}, computers: {} };
  state.computers[computer.id] ??= { folderId, path: relative, base: {} };
  save(dir, state);
}

/** This computer's binding: the declared one, else the lent folder with the
 * same name. */
function bind(state: State, computer: LentComputer): Binding | undefined {
  const bound = state.computers[computer.id];
  if (bound) return computer.folders.some((folder) => folder.id === bound.folderId) ? bound : undefined;
  const same = computer.folders.filter((folder) => folder.name === state.name);
  if (same.length !== 1) return undefined;
  return (state.computers[computer.id] = { folderId: same[0]!.id, path: state.path, base: {} });
}

export interface SyncOptions {
  dir: string;
  computers: LentComputer[];
  computerId: string;
  /** This turn, so a computer is compared once per turn. */
  turn: string;
  /** Compare again even when this turn already did (after a command). */
  again?: boolean;
  request: CopyComputerRequest;
  active: () => boolean;
  /** The check one write on a computer gets. */
  beforeWrite?: (path: string) => Promise<void>;
  now?: () => number;
}

/** Bring one computer and the saved copy in step before (and after) the bot
 * works there. Answers what the bot should know or tell the person. */
export async function followProjectFolder(opts: SyncOptions): Promise<string[]> {
  const state = load(opts.dir);
  const computer = opts.computers.find((entry) => entry.id === opts.computerId);
  if (!state || !computer) return [];
  const binding = bind(state, computer);
  if (!binding) {
    return [`Project folder: "${under(state.name, state.path)}" is not shared on ${computer.name}, so it did not follow. Share a folder of that name there, or name one with action project_folder.`];
  }
  // Once per turn while the bot stays put; again each time it comes back.
  if (!opts.again && binding.turn === opts.turn && state.last?.id === computer.id) return [];
  const notes: string[] = [];
  const last = state.last;
  if (last && last.id !== computer.id) {
    // Whatever the person changed there since: saved first, while it is awake.
    const before = opts.computers.find((entry) => entry.id === last.id);
    const bound = before && bind(state, before);
    if (before && bound) {
      try { notes.push(...await syncComputer(opts, state, before, bound)); delete bound.tell; }
      catch { notes.push(`Project folder: ${before.name} could not be read just now, so its last saved copy is used.`); }
    }
  }
  notes.push(...await syncComputer(opts, state, computer, binding));
  delete binding.tell;
  binding.turn = opts.turn;
  state.last = { id: computer.id, name: computer.name };
  save(opts.dir, state);
  dropUnusedBlobs(opts.dir, state);
  return notes;
}

interface Scan {
  files: Files;
  /** Paths whose absence or content says nothing (not listed, not readable). */
  unknown: (path: string) => boolean;
  skipped: string[];
  missing: boolean;
}

async function scan(opts: SyncOptions, computerId: string, binding: Binding): Promise<Scan> {
  const files: Files = {};
  const skipped: string[] = [];
  const hidden: string[] = [];
  /** Folders whose listing was cut, with the names it did answer. */
  const cut = new Map<string, Set<string>>();
  let missing = false;
  const walk = async (relative: string): Promise<void> => {
    const path = [binding.path, relative].filter(Boolean).join("/");
    const answer = await opts.request({ computer_id: computerId, action: "list_files", folder_id: binding.folderId, ...(path ? { path } : {}) });
    const refused = bridgeRefusal(answer);
    if (refused !== undefined) {
      if (!relative && /ENOENT|no such file/i.test(refused)) { missing = true; return; }
      if (!relative) payload(answer, "Listing the project folder");
      hidden.push(relative);
      skipped.push(`${relative} (${refused})`);
      return;
    }
    const listed = payload(answer, "Listing the project folder") as {
      entries?: Array<{ name: string; type: string }>; truncated?: boolean; stats?: Record<string, { size: number; modified: number }>;
    };
    if (listed.truncated) {
      cut.set(relative, new Set((listed.entries ?? []).map((entry) => entry.name)));
      skipped.push(`${relative || "the folder root"} (more than 200 entries: the ones past the 200 listed are left as they are)`);
    }
    for (const { name, type } of listed.entries ?? []) {
      if (SYSTEM_FILES.has(name.toLowerCase())) continue;
      const rel = under(relative, name);
      if (type === "directory") {
        if (EXCLUDED_DIRS.has(name) || (!binding.path && !relative && name.startsWith(KEPT_COPY))) continue;
        await walk(rel);
        continue;
      }
      if (type !== "file") { hidden.push(rel); skipped.push(`${rel} (${type === "protected" ? "protected" : "a link"})`); continue; }
      const stat = listed.stats?.[name];
      if (stat && stat.size > READ_LIMIT) { hidden.push(rel); skipped.push(`${rel} (over 256 KiB)`); continue; }
      const known = binding.base[rel];
      if (stat && known && known.size === stat.size && known.modified === stat.modified && existsSync(join(opts.dir, "blobs", known.sha))) { files[rel] = known; continue; }
      try {
        const read = await readSource({ request: opts.request, from: { computer_id: computerId, folder_id: binding.folderId, path: "" } }, [binding.path, rel].filter(Boolean).join("/"));
        const data = Buffer.from(read.content, "base64");
        putBlob(opts.dir, read.sha256, data);
        files[rel] = { sha: read.sha256, ...(stat ? { size: stat.size, modified: stat.modified } : {}) };
      } catch (error) {
        if ((error as { code?: string }).code !== "copy_refused") throw error;
        hidden.push(rel);
        skipped.push(`${rel} (${(error as Error).message})`);
      }
    }
  };
  await walk("");
  const unlisted = (path: string) => [...cut].some(([folder, names]) =>
    (!folder || path.startsWith(`${folder}/`)) && !names.has(path.slice(folder ? folder.length + 1 : 0).split("/")[0]!));
  const unknown = (path: string) => unlisted(path) || hidden.some((entry) => !entry || path === entry || path.startsWith(`${entry}/`));
  return { files, unknown, skipped, missing };
}

const stamp = (at: number) => `${new Date(at).toISOString().slice(0, 16).replace("T", " ").replace(":", "h")} UTC`;
const newest = (files: Files, paths: string[]) => Math.max(0, ...paths.map((path) => files[path]?.modified ?? 0));

/** Where the copy that did not win goes: beside the project folder, or inside
 * it when the project is the whole lent folder. Never a folder already there:
 * an earlier kept copy is not written over. */
async function keptCopyDir(opts: SyncOptions, computerId: string, binding: Binding, computerName: string, at: number): Promise<string> {
  const label = `${computerName.replace(/[\\/:\0]/g, " ").trim()}, ${stamp(at)}`;
  for (let number = 1; ; number += 1) {
    if (!opts.active()) throw new Error("The requesting turn ended");
    const suffix = number === 1 ? label : `${label}, ${number}`;
    const dir = binding.path ? `${binding.path} (other copy, ${suffix})` : `${KEPT_COPY}${suffix})`;
    const answer = await opts.request({ computer_id: computerId, action: "list_files", folder_id: binding.folderId, path: dir });
    const refused = bridgeRefusal(answer);
    if (refused !== undefined && /ENOENT|no such file/i.test(refused)) return dir;
    if (refused !== undefined && !/ENOTDIR|not a directory/i.test(refused)) payload(answer, `Looking for a free name for ${dir}`);
  }
}

async function syncComputer(opts: SyncOptions, state: State, computer: LentComputer, binding: Binding): Promise<string[]> {
  if (!opts.active()) throw new Error("The requesting turn ended");
  const now = opts.now ?? Date.now;
  const folder = computer.folders.find((entry) => entry.id === binding.folderId)!;
  const found = await scan(opts, computer.id, binding);
  if (found.missing) binding.base = {};
  const here = found.files;
  const notes: string[] = [];
  const failed: string[] = [];
  const inFolder = (path: string) => [binding.path, path].filter(Boolean).join("/");
  const persist = () => save(opts.dir, state);

  /** One verified write; false when the computer refused that file. */
  const write = async (path: string, content: string, sha: string, expected?: string | null): Promise<boolean> => {
    if (!opts.active()) throw new Error("The requesting turn ended");
    try {
      await opts.beforeWrite?.(path);
      await writeVerified({ request: opts.request, to: { computer_id: computer.id, folder_id: binding.folderId, path: "" } }, path, content, sha, expected);
      return true;
    } catch (error) {
      if ((error as { code?: string }).code !== "copy_refused" && (error as { code?: string }).code !== "safety_blocked") throw error;
      failed.push(`${path} (${(error as Error).message})`);
      return false;
    }
  };
  /** One file of a kept copy. Nothing there is overwritten: the same bytes are
   * a kept copy resumed, anything else gets a free name beside it. */
  const keepAt = async (path: string, content: string, sha: string): Promise<boolean> => {
    for (let number = 1; ; number += 1) {
      const name = number === 1 ? path : path.replace(/((?<=[^/])\.[^./]*)?$/, ` (${number})$1`);
      const before = failed.length;
      if (await write(name, content, sha, null)) return true;
      if (!/EEXIST|already exists/i.test(failed.at(-1) ?? "")) return false;
      failed.length = before;
      const there = await opts.request({ computer_id: computer.id, action: "read_file", folder_id: binding.folderId, path: name, encoding: "base64" });
      if (bridgeRefusal(there) === undefined && payload(there, `Reading ${name}`).sha256 === sha) return true;
    }
  };
  /** A file of this computer written somewhere else in the same lent folder. */
  const keep = async (path: string, dir: string) => {
    const read = await readSource({ request: opts.request, from: { computer_id: computer.id, folder_id: binding.folderId, path: "" } }, inFolder(path));
    return keepAt(under(dir, path), read.content, read.sha256);
  };

  // A write of ours that did not finish is not a change made on this computer.
  const half = binding.writing;
  if (half && here[half] && here[half]!.sha !== state.files[half]?.sha && here[half]!.sha !== binding.base[half]?.sha) {
    const dir = await keptCopyDir(opts, computer.id, binding, `${computer.name}, unfinished`, now());
    if (await keep(half, dir)) {
      binding.base[half] = here[half]!;
      (binding.tell ??= []).push(`Project folder: "${half}" was changed while its restore was unfinished; that version is kept in "${under(folder.name, dir)}". Tell the person.`);
    }
  }
  delete binding.writing;

  // A computer still holding a removed file untouched has it in its record, so
  // that is no change. A file that comes back is not in it: it is added again.
  const changed = Object.keys(here).filter((path) => here[path]!.sha !== binding.base[path]?.sha && here[path]!.sha !== state.files[path]?.sha);
  const gone = Object.keys(binding.base).filter((path) => !here[path] && !found.unknown(path));
  const moved = Object.keys(state.files).filter((path) => {
    const sha = state.files[path]!.sha;
    return sha !== binding.base[path]?.sha && sha !== here[path]?.sha;
  });
  const take = (path: string) => { state.files[path] = { ...here[path]!, modified: here[path]!.modified ?? now() }; };
  // Removed here and untouched elsewhere: the saved copy stops holding it.
  for (const path of gone) if (state.files[path]?.sha === binding.base[path]!.sha) delete state.files[path];

  // Two copies compete only where both sides touched files the other knows. A
  // file only one side has is added to the folder, and makes no side win.
  const mineEdits = changed.filter((path) => state.files[path] || binding.base[path]);
  const theirEdits = moved.filter((path) => here[path] || binding.base[path]);
  if (!binding.aside && mineEdits.length && theirEdits.length) {
    const mine = newest(here, mineEdits);
    const theirs = newest(state.files, theirEdits);
    // Without a date from this computer, the copy the bot last worked on wins.
    const winner = mine > theirs ? "local" : "saved";
    const loser = winner === "saved" ? { name: computer.name, at: mine || now() } : { name: state.last?.name ?? "the saved copy", at: theirs || now() };
    binding.aside = { dir: await keptCopyDir(opts, computer.id, binding, loser.name, loser.at), winner, done: false };
    persist();
  }
  const aside = binding.aside;
  if (aside) {
    if (!aside.done) {
      // The whole other copy lands before anything is overwritten.
      if (aside.winner === "saved") for (const path of Object.keys(here)) await keep(path, aside.dir);
      // Deepest first: a file named like a folder then gets a name beside it.
      else for (const [path, entry] of Object.entries(state.files).sort(([a], [b]) => b.split("/").length - a.split("/").length)) await keepAt(under(aside.dir, path), blob(opts.dir, entry.sha), entry.sha);
      if (failed.length) throw new Error(`The other copy could not be kept, so nothing was overwritten: ${failed.join("; ")}`);
      aside.done = true;
      aside.kept = Object.fromEntries(Object.entries(here).map(([path, entry]) => [path, entry.sha]));
      persist();
    } else if (aside.winner === "saved") {
      // Edited while the restore was stopped: kept too, apart from the first.
      const edited = mineEdits.filter((path) => here[path]!.sha !== aside.kept?.[path]);
      const dir = edited.length ? await keptCopyDir(opts, computer.id, binding, `${computer.name}, later`, now()) : "";
      for (const path of edited) if (!await keep(path, dir)) throw new Error(`The other copy could not be kept, so nothing was overwritten: ${failed.join("; ")}`);
    }
    // This computer's copy is the folder: what it holds wins. Else only what
    // it alone added joins the saved copy.
    const taken = aside.winner === "local"
      ? Object.keys(here).filter((path) => state.files[path] || here[path]!.sha !== binding.base[path]?.sha)
      : changed.filter((path) => !state.files[path]);
    for (const path of taken) take(path);
    (binding.tell ??= []).push(`Project folder: it changed on two computers since the last save. The most recent copy is now the folder; the other one is kept beside it in "${under(folder.name, aside.dir)}". Nothing was deleted. Tell the person.`);
    // A win of this computer is applied once. An interrupted restore then
    // resumes as an ordinary comparison, over whatever was saved meanwhile.
    if (aside.winner === "local") {
      binding.base = { ...binding.base, ...here };
      delete binding.aside;
      persist();
    }
  } else {
    for (const path of changed) take(path);
  }

  // What the saved copy holds and this computer does not.
  let written = 0;
  const after: Files = { ...Object.fromEntries(Object.entries(binding.base).filter(([path]) => found.unknown(path))), ...here };
  for (const [path, entry] of Object.entries(state.files)) {
    if (here[path]?.sha === entry.sha || found.unknown(path)) continue;
    if (!folder.write) { failed.push(`${path} (this folder is read-only)`); continue; }
    binding.writing = path;
    persist();
    // Only over the version the scan saw: a later edit, or a file it did not
    // list, stays as it is and the next comparison looks at it.
    if (await write(inFolder(path), blob(opts.dir, entry.sha), entry.sha, here[path]?.sha ?? null)) {
      after[path] = { sha: entry.sha };
      binding.base[path] = { sha: entry.sha };
      written += 1;
    } else if (binding.base[path] && !(binding.aside && here[path])) after[path] = binding.base[path]!;
    delete binding.writing;
    persist();
  }
  // A file that did not land keeps its old record, so the next turn retries.
  // Once this computer's copy was kept aside, what it holds is recorded: only
  // the restore is retried, never the two-copy case again.
  binding.base = after;
  delete binding.aside;
  persist();

  notes.push(...binding.tell ?? []);
  if (written) notes.push(`Project folder: ${written} file(s) brought up to date on ${computer.name} in "${under(folder.name, binding.path)}".`);
  if (failed.length) notes.push(`Project folder: not restored on ${computer.name}: ${failed.join("; ")}`);
  if (found.skipped.length) notes.push(`Project folder: these do not follow from ${computer.name}: ${found.skipped.join("; ")}`);
  return notes;
}

/** The bot's own write inside its project is saved at once. */
export function recordProjectWrite(dir: string, computerId: string, folderId: string, path: string, data: Buffer, now = Date.now()): void {
  const state = load(dir);
  const binding = state?.computers[computerId];
  if (!state || !binding || binding.folderId !== folderId || data.length > READ_LIMIT) return;
  const full = cleanPath(path);
  if (binding.path && !full.startsWith(`${binding.path}/`)) return;
  const relative = binding.path ? full.slice(binding.path.length + 1) : full;
  if (!relative || SYSTEM_FILES.has(relative.split("/").at(-1)!.toLowerCase()) || relative.split("/").slice(0, -1).some((part) => EXCLUDED_DIRS.has(part)) || (!binding.path && relative.startsWith(KEPT_COPY))) return;
  const sha = sha256(data);
  putBlob(dir, sha, data);
  // Only over a version this computer was in step with: else the next
  // comparison sees both, and keeps both.
  if (binding.base[relative]?.sha !== state.files[relative]?.sha) return;
  state.files[relative] = { sha, modified: now };
  binding.base[relative] = { sha };
  save(dir, state);
}
