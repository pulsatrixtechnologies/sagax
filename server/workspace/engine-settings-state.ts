/** The engines' settings files (engine-settings-files.ts) as they are on the disk at one moment, and how they are put back
 * as they were: created ones gone, changed, removed, renamed or relinked ones back byte for byte. Nothing is deleted: what
 * was found in their place is set aside in a folder no engine reads. */
import {
  chmodSync, closeSync, constants, cpSync, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync,
  statSync, symlinkSync, writeFileSync, type BigIntStats,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, resolve, sep } from "node:path";

import { canonicalJson } from "../../shared/canonical-json.ts";
import { renameWithRetry } from "../atomic.ts";
import { PART_FILES, type SettingsFields, type SettingsPlace } from "./engine-settings-files.ts";

type Item =
  /** `data` null: too big to keep; `fields`: what is compared of it when only some of it is settings. */
  | { kind: "file"; stamp: string; mode: number; data: Buffer | null; rule?: SettingsFields; fields?: ReadonlyMap<string, unknown> }
  | { kind: "link"; target: string }
  | { kind: "other" };
export interface Taken { items: Map<string, Item>; folders: Set<string> }
/** `back`: put back as they were. `lost`: changed, and too big to have been kept: taken out of the engines' way. */
export interface PutBack { back: string[]; lost: string[] }

/** Kept in memory while a confined turn is at work, for one place. */
const KEPT_MAX = 64 * 1024 * 1024;
/** Entries of one place: past it the rest is not watched. */
const ITEMS_MAX = 20_000;
const DEPTH_MAX = 16;
/** Copies being put in place by Sagax itself (bots/bot-plugins.ts), and what no engine loads by itself. */
const PASSED = /\.(?:staging|previous|tmp)-|^\.checkout$|^\.DS_Store$|^node_modules$|^\.git$/;
const PASSES = 12;

const under = (path: string, folder: string): boolean => path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep);

function stampOf(path: string): BigIntStats | null {
  try { return lstatSync(path, { bigint: true }); } catch { return null; }
}

/** Read without following a link nor waiting on a pipe. */
function bytesOf(path: string): Buffer | null {
  let file: number | undefined;
  try {
    file = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0));
    return fstatSync(file).isFile() ? readFileSync(file) : null;
  } catch { return null; } finally { if (file !== undefined) closeSync(file); }
}

const empty = (value: unknown): boolean => value === undefined || value === null || value === false || value === "" || (typeof value === "object" && Object.keys(value).length === 0);
const parsed = (data: Buffer | null): Record<string, unknown> | null => {
  try { const value: unknown = JSON.parse(data!.toString("utf8")); return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null; } catch { return null; }
};

/** The settings among a file's fields, each by its path. A field that says nothing is as one that is not there. */
function fieldsOf(document: Record<string, unknown>, rule: SettingsFields): Map<string, unknown> {
  const found = new Map<string, unknown>();
  const walk = (value: unknown, path: string[], left: string[]): void => {
    if (!left.length) { if (!empty(value)) found.set(JSON.stringify(path), value); return; }
    if (value === null || typeof value !== "object") return;
    const names = left[0] === "*" ? Object.keys(value) : [left[0]!];
    for (const name of names) walk((value as Record<string, unknown>)[name], [...path, name], left.slice(1));
  };
  if (rule.only) for (const pattern of rule.only) walk(document, [], pattern.split("."));
  else for (const name of Object.keys(document)) if (!rule.but?.includes(name)) walk(document, [], [name]);
  return found;
}

const sameFields = (a: ReadonlyMap<string, unknown>, b: ReadonlyMap<string, unknown>): boolean => a.size === b.size && [...a].every(([path, value]) => b.has(path) && canonicalJson(b.get(path)) === canonicalJson(value));

/** Reads one place. `last`: what was read before, whose bytes are used again for a file nothing touched. */
class Reading {
  readonly items = new Map<string, Item>();
  readonly folders = new Set<string>();
  private readonly seen = new Map<string, boolean>();
  private kept = 0;
  private readonly place: SettingsPlace;
  private readonly last: Taken | undefined;

  constructor(place: SettingsPlace, last?: Taken) { this.place = place; this.last = last; }

  all(): Taken {
    for (const [name, rule] of this.place.files) if (this.reaches(name)) this.entry(join(this.place.root, name), rule);
    for (const part of this.place.parts) if (this.reaches(part) && this.folder(join(this.place.root, part))) this.part(join(this.place.root, part));
    return { items: this.items, folders: this.folders };
  }

  /** The folders on the way to it, each read once. A link among them is an item of its own. */
  private reaches(name: string): boolean {
    let path = this.place.root;
    const parts = name.split("/").slice(0, -1);
    for (const part of [null, ...parts]) {
      if (part !== null) path = join(path, part);
      if (!this.folder(path)) return false;
    }
    return true;
  }

  private folder(path: string): boolean {
    let is = this.seen.get(path);
    if (is === undefined) {
      const stat = stampOf(path);
      if (stat?.isSymbolicLink()) this.link(path);
      is = stat?.isDirectory() === true || (stat?.isSymbolicLink() === true && isFolder(path));
      if (is) this.folders.add(path);
      this.seen.set(path, is);
    }
    return is;
  }

  private link(path: string): void {
    try { this.items.set(path, { kind: "link", target: readlinkSync(path) }); } catch { /* gone meanwhile */ }
  }

  private part(path: string, depth = 0): void {
    let names: string[];
    try { names = readdirSync(path).sort(); } catch { return; }
    for (const name of names) {
      if (PASSED.test(name) || this.items.size >= ITEMS_MAX) continue;
      const entry = join(path, name);
      const stat = stampOf(entry);
      if (!stat) continue;
      if (stat.isSymbolicLink()) this.link(entry);
      if (this.place.whole) {
        // a link of the bot's own leads to what is not: another place's to read
        if (stat.isDirectory()) { this.folders.add(entry); if (depth < DEPTH_MAX) this.part(entry, depth + 1); }
        else if (!stat.isSymbolicLink()) this.entry(entry);
      } else if (this.folder(entry)) {
        for (const file of PART_FILES) if (!file.includes("/") || this.folder(join(entry, dirname(file)))) this.entry(join(entry, file));
      } else this.entry(entry);
    }
  }

  private entry(path: string, rule?: SettingsFields): void {
    const stat = stampOf(path);
    if (!stat || stat.isDirectory()) return;
    if (stat.isSymbolicLink()) {
      this.link(path);
      if (this.place.whole) return;
      let real: string;
      try { real = realpathSync(path); } catch { return; }
      if (real !== path && !this.items.has(real) && stampOf(real)?.isFile()) this.entry(real, rule);
      return;
    }
    if (!stat.isFile()) { this.items.set(path, { kind: "other" }); return; }
    const stamp = [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
    const before = this.last?.items.get(path);
    if (before?.kind === "file" && before.stamp === stamp) { this.kept += before.data?.length ?? 0; this.items.set(path, before); return; }
    const data = this.kept + Number(stat.size) <= KEPT_MAX ? bytesOf(path) : null;
    this.kept += data?.length ?? 0;
    const document = rule && parsed(data);
    this.items.set(path, { kind: "file", stamp, mode: Number(stat.mode) & 0o7777, data, ...(document ? { rule, fields: fieldsOf(document, rule) } : {}) });
  }
}

function isFolder(path: string): boolean {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

export const takeSettings = (place: SettingsPlace, last?: Taken): Taken => new Reading(place, last).all();

function same(a: Item, b: Item): boolean {
  if (a.kind === "link" && b.kind === "link") return a.target === b.target;
  if (a.kind !== "file" || b.kind !== "file") return a.kind === b.kind;
  if (a.stamp === b.stamp) return true;
  if (a.fields && b.fields) return sameFields(a.fields, b.fields);
  return a.data !== null && b.data !== null && a.mode === b.mode && a.data.equals(b.data);
}

/** What changed since, the entries that hold others first; a folder that was not there counts whole. */
function changed(place: SettingsPlace, before: Taken, now: Taken): string[] {
  const paths = new Set<string>();
  for (const [path, item] of now.items) {
    const was = before.items.get(path);
    if (was ? same(was, item) : (item.kind === "file" && item.fields?.size === 0)) continue;
    // where a link of someone's leads is theirs: only what stands in the place itself is ever moved
    if (!was && !under(path, place.root)) continue;
    paths.add(was ? path : newFolder(path, place, before));
  }
  for (const path of before.items.keys()) if (!now.items.has(path)) paths.add(path);
  return [...paths].sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
}

/** The highest folder above it that was not there. */
function newFolder(path: string, place: SettingsPlace, before: Taken): string {
  let top = path;
  for (let at = dirname(path); at !== place.root && under(at, place.root); at = dirname(at)) if (!before.folders.has(at) && !before.items.has(at)) top = at;
  return top;
}

/** Moves what stands at a path out of the engines' way, whole and unread. */
function setAside(path: string, aside: string): void {
  if (!stampOf(path)) return;
  mkdirSync(aside, { recursive: true, mode: 0o700 });
  const to = join(aside, `${randomUUID().slice(0, 8)}-${basename(path)}`);
  try { renameWithRetry(path, to); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    cpSync(path, to, { recursive: true, verbatimSymlinks: true });
    rmSync(path, { recursive: true, force: true });
  }
}

/** Every folder on the way to it is one. */
function makeRoom(path: string, aside: string): void {
  const parent = dirname(path);
  if (parent === path || isFolder(parent)) return;
  makeRoom(parent, aside);
  setAside(parent, aside);
  mkdirSync(parent, { mode: 0o700 });
}

function writeWhole(path: string, data: Buffer, mode: number): void {
  const temporary = join(dirname(path), `.${randomUUID()}.tmp-settings`);
  try {
    const file = openSync(temporary, "wx", mode);
    try { writeFileSync(file, data); fchmodSync(file, mode); } finally { closeSync(file); }
    renameWithRetry(temporary, path);
  } finally { rmSync(temporary, { force: true }); }
}

/** The file with its settings as they were and all the rest as it is now: a sign-in made meanwhile stays. */
function withFields(now: Item | undefined, before: Extract<Item, { kind: "file" }>): Buffer {
  const document = now?.kind === "file" ? parsed(now.data) : null;
  if (!document || !before.rule || !before.fields || now?.kind !== "file") return before.data!;
  const set = (path: string[], value: unknown): void => {
    let at: Record<string, unknown> = document;
    for (const name of path.slice(0, -1)) { if (at[name] === null || typeof at[name] !== "object") { if (value === undefined) return; at[name] = {}; } at = at[name] as Record<string, unknown>; }
    if (value === undefined) delete at[path.at(-1)!]; else at[path.at(-1)!] = value;
  };
  for (const path of fieldsOf(document, before.rule).keys()) if (!before.fields.has(path)) set(JSON.parse(path) as string[], undefined);
  for (const [path, value] of before.fields) set(JSON.parse(path) as string[], value);
  return canonicalJson(document) === canonicalJson(parsed(before.data)) ? before.data! : Buffer.from(JSON.stringify(document, null, 2));
}

function putOne(path: string, was: Item | undefined, now: Item | undefined, aside: string): "back" | "lost" {
  if (!was) {
    // only its settings are not theirs: the rest of the file, an account, stays
    const rest = now?.kind === "file" && now.rule && now.fields ? withFields(now, { ...now, fields: new Map() }) : null;
    if (rest && !empty(parsed(rest)) && now?.kind === "file") { writeWhole(path, rest, now.mode); return "back"; }
    setAside(path, aside);
    return "back";
  }
  makeRoom(path, aside);
  if (was.kind === "file" && now?.kind === "file" && was.data && now.data?.equals(was.data)) { chmodSync(path, was.mode); return "back"; }
  if (was.kind === "file" && was.fields && was.data && now?.kind === "file") { writeWhole(path, withFields(now, was), was.mode); return "back"; }
  setAside(path, aside);
  if (was.kind === "link") { symlinkSync(was.target, path, process.platform === "win32" ? "junction" : undefined); return "back"; }
  if (was.kind === "other" || !was.data) return "lost";
  writeWhole(path, was.data, was.mode);
  return "back";
}

/** Puts a place back as it was. `aside`: where what stood there goes. */
export function putBackSettings(place: SettingsPlace, before: Taken, aside: string): PutBack {
  const back = new Set<string>(), lost = new Set<string>();
  for (let pass = 0; pass < PASSES; pass += 1) {
    const now = takeSettings(place, before);
    const all = changed(place, before, now).filter((path) => !lost.has(path));
    // one that holds others goes first, then the place is read again: they may be right once it is, and so may the file
    // a link leads to
    const first = all.filter((path) => !all.some((other) => other !== path && under(path, other)));
    const here = first.filter((path) => under(path, place.root));
    const paths = here.length ? here : first;
    if (!paths.length) break;
    for (const path of paths) {
      try { (putOne(path, before.items.get(path), now.items.get(path), aside) === "back" ? back : lost).add(path); }
      catch (error) { lost.add(path); console.error(`[engine-settings] could not be put back: ${error instanceof Error ? (error as NodeJS.ErrnoException).code ?? error.name : "error"}`); }
    }
  }
  return { back: [...back].filter((path) => !lost.has(path)), lost: [...lost] };
}

/** Takes what is at or below a path as it is now, and nothing else. */
export function acceptSettings(place: SettingsPlace, before: Taken, path: string): Taken {
  const now = takeSettings(place, before);
  const items = new Map([...before.items].filter(([at]) => !under(at, path)));
  for (const [at, item] of now.items) if (under(at, path)) items.set(at, item);
  // the folders on the way there may be new too
  return { items, folders: new Set([...before.folders, ...[...now.folders].filter((at) => under(at, path) || under(path, at))]) };
}

/** Whether something written at a path can change a place. */
export function settingsTouched(place: SettingsPlace, path: string): boolean {
  const at = resolve(path);
  if (under(place.root, at)) return true;
  return under(at, place.root) && [...place.files.map(([name]) => name), ...place.parts].some((name) => { const one = join(place.root, name); return under(at, one) || under(one, at); });
}
