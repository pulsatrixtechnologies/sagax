// Page sync settings (#8597, lot 2 of #6453): the person's repository and
// the per-page choices (synced yes/no, records included yes/no). No
// UI yet (lot 4).
//
// Whose settings: one set of settings per person (their principal id;
// `local` on a one-person server), kept in one file each
// (page-sync/<personId>.json, 0600 in a 0700 folder), read once and kept in
// memory. Nothing here is shared with other people of the organization:
// every call names its person, and a person's file is never read for
// another one.
//
// Defaults, per #6453: a person has no repository until they set one, no
// page is synced until the person switches it on, and a page's own records
// stay out of the repository by default (`includeRecords` off).
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { writeFileAtomic } from "../atomic.ts";

/** A GitHub repository of the form `owner/name`, as the person's sync
 * target. The GitHub connection is the person's own (server/github/
 * github-connect.ts); only the repository name is kept here. */
const REPOSITORY = /^[\w][\w.-]{0,38}\/(?!\.{1,2}$)[\w.-]{1,100}$/;

const PERSON_ID = /^[\w][\w.@-]{0,79}$/;
const PAGE_ID = /^[A-Za-z0-9_-]{8,40}$/;

/** One page's choice. Absent on disk until the person changes it. */
export interface PageSyncChoice {
  /** The page is in the repository (the person switched it on). */
  synced: boolean;
  /** The page's own records go into the repository as files; off by
   * default, so a page's records stay in the app. */
  includeRecords: boolean;
}

export const DEFAULT_PAGE_SYNC_CHOICE: PageSyncChoice = { synced: false, includeRecords: false };

/** What is stored: only what was set, never a default. */
interface StoredPersonSettings {
  repository?: string;
  pages?: Record<string, { synced?: boolean; includeRecords?: boolean }>;
}

/** What reads get: the repository (null when unset) and a choice per page
 * with the defaults filled in. */
export interface PersonPageSyncSettings {
  repository: string | null;
  pages: Record<string, PageSyncChoice>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** The stored settings of a person (absent or broken: nothing set). */
export function storedPersonSettings(raw: unknown): StoredPersonSettings {
  if (!isRecord(raw)) return {};
  const out: StoredPersonSettings = {};
  if (typeof raw.repository === "string" && REPOSITORY.test(raw.repository)) out.repository = raw.repository;
  if (isRecord(raw.pages)) {
    const pages: StoredPersonSettings["pages"] = {};
    for (const [pageId, choice] of Object.entries(raw.pages)) {
      if (!PAGE_ID.test(pageId) || !isRecord(choice)) continue;
      pages[pageId] = {
        ...(typeof choice.synced === "boolean" ? { synced: choice.synced } : {}),
        ...(typeof choice.includeRecords === "boolean" ? { includeRecords: choice.includeRecords } : {}),
      };
    }
    if (Object.keys(pages).length) out.pages = pages;
  }
  return out;
}

/** The settings in force: the defaults of #6453 over what was set. */
export function personSettingsOf(stored: StoredPersonSettings): PersonPageSyncSettings {
  const pages: PersonPageSyncSettings["pages"] = {};
  for (const [pageId, choice] of Object.entries(stored.pages ?? {})) {
    pages[pageId] = {
      synced: choice.synced ?? DEFAULT_PAGE_SYNC_CHOICE.synced,
      includeRecords: choice.includeRecords ?? DEFAULT_PAGE_SYNC_CHOICE.includeRecords,
    };
  }
  return { repository: stored.repository ?? null, pages };
}

/** The stored settings after a change, dropping defaults the person never
 * chose, so the file stays only what was set. */
export function storedAfterChoice(stored: StoredPersonSettings, pageId: string, choice: Partial<PageSyncChoice>): StoredPersonSettings {
  const pages = { ...stored.pages };
  const kept: { synced?: boolean; includeRecords?: boolean } = { ...pages[pageId] };
  // a value back at its default is dropped, so the file holds only what the
  // person chose
  if (typeof choice.synced === "boolean") setOrDrop(kept, "synced", choice.synced === DEFAULT_PAGE_SYNC_CHOICE.synced ? undefined : choice.synced);
  if (typeof choice.includeRecords === "boolean") setOrDrop(kept, "includeRecords", choice.includeRecords === DEFAULT_PAGE_SYNC_CHOICE.includeRecords ? undefined : choice.includeRecords);
  if (kept.synced === undefined && kept.includeRecords === undefined) delete pages[pageId];
  else pages[pageId] = kept;
  if (Object.keys(pages).length) return { ...stored, pages };
  const next = { ...stored };
  delete next.pages;
  return next;
}

function setOrDrop(target: { synced?: boolean; includeRecords?: boolean }, key: "synced" | "includeRecords", value: boolean | undefined): void {
  if (value === undefined) delete target[key];
  else target[key] = value;
}

export type PageSyncSettingsError = { ok: false; status: 400 | 404; code: "bad_request" | "not_found"; error: string };

export class PageSyncSettings {
  private readonly cache = new Map<string, StoredPersonSettings>();
  private readonly dir: string | null;

  /** `dir`: where the people's files live; null keeps everything in memory
   * (tests). */
  constructor(dir: string | null) {
    this.dir = dir;
  }

  private file(personId: string): string | null {
    return this.dir && PERSON_ID.test(personId) ? join(this.dir, `${personId}.json`) : null;
  }

  private load(personId: string): StoredPersonSettings {
    const cached = this.cache.get(personId);
    if (cached) return cached;
    let data: StoredPersonSettings = {};
    const file = this.file(personId);
    if (file && existsSync(file)) {
      try {
        data = storedPersonSettings(JSON.parse(readFileSync(file, "utf8")));
      } catch {
        // unreadable: the person's settings start unset rather than failing every call
      }
    }
    this.cache.set(personId, data);
    return data;
  }

  private save(personId: string, data: StoredPersonSettings): void {
    this.cache.set(personId, data);
    const file = this.file(personId);
    if (!file) return;
    mkdirSync(this.dir!, { recursive: true, mode: 0o700 });
    writeFileAtomic(file, JSON.stringify(data), { mode: 0o600 });
  }

  /** The settings in force for one person. */
  get(personId: string): PersonPageSyncSettings {
    return personSettingsOf(this.load(personId));
  }

  /** The repository the person's pages sync to; `null` until they set one. */
  repository(personId: string): string | null {
    return this.load(personId).repository ?? null;
  }

  /** One page's choice, defaults included. */
  pageChoice(personId: string, pageId: string): PageSyncChoice {
    return personSettingsOf(this.load(personId)).pages[pageId] ?? { ...DEFAULT_PAGE_SYNC_CHOICE };
  }

  /** Set (or clear, with `null`) the person's repository. */
  setRepository(personId: string, repository: string | null): { ok: true } | PageSyncSettingsError {
    if (repository !== null && !REPOSITORY.test(repository)) return { ok: false, status: 400, code: "bad_request", error: "A repository is owner/name." };
    const data = this.load(personId);
    if (repository === null) {
      const next = { ...data };
      delete next.repository;
      this.save(personId, next);
    } else {
      this.save(personId, { ...data, repository });
    }
    return { ok: true };
  }

  /** Change one page's choice; a page with nothing left to say is dropped,
   * so the defaults read again. */
  setPageChoice(personId: string, pageId: string, choice: Partial<PageSyncChoice>): { ok: true; choice: PageSyncChoice } | PageSyncSettingsError {
    if (!PAGE_ID.test(pageId)) return { ok: false, status: 400, code: "bad_request", error: "Unknown page." };
    if ((choice.synced !== undefined && typeof choice.synced !== "boolean") || (choice.includeRecords !== undefined && typeof choice.includeRecords !== "boolean")) {
      return { ok: false, status: 400, code: "bad_request", error: "A sync choice is a yes or a no." };
    }
    this.save(personId, storedAfterChoice(this.load(personId), pageId, choice));
    return { ok: true, choice: this.pageChoice(personId, pageId) };
  }

  /** One choice for all current pages, preserving per-page records opt-ins. */
  selectAll(personId: string, ids: string[]): void {
    const data = this.load(personId);
    const pages = { ...data.pages };
    for (const id of ids) if (PAGE_ID.test(id)) pages[id] = { ...pages[id], synced: true };
    this.save(personId, { ...data, pages });
  }

  /** The person is deleted: their settings go. */
  forget(personId: string): void {
    this.cache.delete(personId);
    const file = this.file(personId);
    if (file) rmSync(file, { force: true });
  }
}