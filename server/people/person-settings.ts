// A person's own Settings > Developer > Experimental choices and browser profiles on an
// organization server (#1098, 2026-10-27, shared/person-settings.ts). One
// file per person, `principals/<id>/person-settings.json` (mode 0600), read
// and written only for that person (server/routes/person-settings.ts). A
// solo server has one person, who edits the installation itself: no file.
//
// - features: the person's own value of a personal Experimental switch;
//   absent follows the installation's.
// - browserProfiles: the person's own signed-in browser sessions for their
//   own bots. Each one's storage is that person's alone
//   (personalProfilePartition): another person's bot never names it.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  isPersonalBrowserProfileId,
  isPersonalFeature,
  MAX_PERSONAL_BROWSER_PROFILES,
  PERSONAL_BROWSER_PROFILE_PREFIX,
  type PersonalFeature,
} from "../../shared/person-settings.ts";
import { cleanDisabledModels, cleanFavoriteModels } from "../../shared/offered-models.ts";
import { cleanHarnessDefaults } from "../../shared/harness-matrix.ts";
import { cleanContextDefaults } from "../../shared/context-size.ts";
import { cleanAccountSwitchDefaults, type AccountSwitchSetting } from "../../shared/account-switch.ts";
import { savedToolTests, type ToolTestResult } from "../../shared/model-tool-test.ts";
import { cleanModeModels, modeModelsEmpty, readSummaryModel, type SummaryChoice, type ModeModels } from "../../shared/mode-models.ts";
import { readAtRestTextSync } from "../encryption/content-at-rest.ts";
import { writeFileAtomic } from "../atomic.ts";

export const PERSON_SETTINGS_FILE = "person-settings.json";
const PRINCIPAL = /^[a-z0-9][a-z0-9_-]{0,80}$/;

export interface PersonalBrowserProfile { id: string; name: string }

export interface PersonSettings {
  features: Partial<Record<PersonalFeature, boolean>>;
  browserProfiles: PersonalBrowserProfile[];
  /** 2026-10-30 (lot 2): the models this person turned off for their own
   * bots, Auto and voice, as `<engine>/<model>` (shared/offered-models.ts).
   * Absent when none. */
  disabledModels?: string[];
  /** The last manual check per provider and model. Never a switch. */
  toolTests?: Record<string, ToolTestResult>;
  /** #2050: the models this person starred in the model selector, as
   * `<engine>/<model>`, in star order. Absent when none. */
  favoriteModels?: string[];
  /** #4329 lot 5: what runs this person's bots for each provider ("Runs
   * with" on a provider's page), `{ <provider id>: <driver kind> }`. Absent
   * when none. */
  harnessByProvider?: Record<string, string>;
  /** #4417: this person's default context size per provider,
   * `{ <provider id>: <tokens> }` (shared/context-size.ts). Absent when none. */
  contextByProvider?: Record<string, number>;
  /** #5014 (D-20261119-050): this person's account strategy per provider,
   * `{ <provider id>: { strategy, threshold } }` (shared/account-switch.ts).
   * Absent when none. */
  accountSwitchByProvider?: Record<string, AccountSwitchSetting>;
  /** M-20261125-074: the person's own modes (shared/mode-models.ts). */
  modeModels?: ModeModels;
  summaryModel?: SummaryChoice | null;
  /** #1940: days before a pending approval in this person's inbox expires
   * (0 = never). Absent follows the organization setting, then the env /
   * default (7). */
  pendingApprovalExpireDays?: number;
  /** Open requests hidden from this person’s Today inbox. */
  ignoredApprovals?: string[];
  /** #3424: this person's own About me on an organization server, the text
   * every bot of theirs receives with each turn (the operator's stays the
   * server's profile). Absent when empty. */
  aboutMe?: string;
  notebook?: { name: string; addedAt: number; failed: boolean };
  /** #5180: Act as may use this person's account or API key. Absent means
   * no. The person sets it; an admin does not. */
  allowPersonalCredentialWhenActingAs?: boolean;
  /** Learned routing for this person's accounts. Absent means off. It picks
   * an account only, never the model the person chose. */
  learnedRouting?: boolean;
}

/** The server's limit for About me (server/config.ts profile.aboutMe). */
export const ABOUT_ME_MAX = 24_000;

export class PersonSettingsError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** The person's id as a file name, or null. */
export function personSettingsPrincipal(principalId: string | null | undefined): string | null {
  const id = principalId?.trim().toLowerCase() ?? "";
  return PRINCIPAL.test(id) ? id : null;
}

/** The storage a person's profile runs on: theirs alone, never an
 * installation profile's (those have no `p-` prefix and no hash). */
export function personalProfilePartition(principalId: string, profileId: string): string {
  const owner = createHash("sha256").update(principalId).digest("hex").slice(0, 12);
  return `p-${owner}-${profileId}`;
}

export function newPersonalProfileId(): string {
  return `${PERSONAL_BROWSER_PROFILE_PREFIX}${randomBytes(16).toString("hex")}`;
}

function cleanName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const name = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return name && name.length <= 40 ? name : null;
}

function parse(value: unknown): PersonSettings {
  const raw = (value && typeof value === "object" && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  const features: PersonSettings["features"] = {};
  const rawFeatures = raw.features && typeof raw.features === "object" && !Array.isArray(raw.features) ? raw.features as Record<string, unknown> : {};
  for (const [key, on] of Object.entries(rawFeatures)) if (isPersonalFeature(key) && typeof on === "boolean") features[key] = on;
  const browserProfiles: PersonalBrowserProfile[] = [];
  const seen = new Set<string>();
  for (const entry of Array.isArray(raw.browserProfiles) ? raw.browserProfiles : []) {
    const id = (entry as { id?: unknown } | null)?.id;
    const name = cleanName((entry as { name?: unknown } | null)?.name);
    if (!isPersonalBrowserProfileId(id) || !name || seen.has(id) || browserProfiles.length >= MAX_PERSONAL_BROWSER_PROFILES) continue;
    seen.add(id);
    browserProfiles.push({ id, name });
  }
  const disabledModels = cleanDisabledModels(raw.disabledModels);
  const favoriteModels = cleanFavoriteModels(raw.favoriteModels);
  const harnessByProvider = cleanHarnessDefaults(raw.harnessByProvider);
  const contextByProvider = cleanContextDefaults(raw.contextByProvider);
  const accountSwitchByProvider = cleanAccountSwitchDefaults(raw.accountSwitchByProvider);
  const modeModels = cleanModeModels(raw.modeModels);
  const pendingApprovalExpireDays = parseExpireDays(raw.pendingApprovalExpireDays);
  const ignoredApprovals = Array.isArray(raw.ignoredApprovals)
    ? [...new Set(raw.ignoredApprovals.filter((key): key is string => typeof key === "string" && key.length > 0))]
    : [];
  const aboutMe = typeof raw.aboutMe === "string" && raw.aboutMe.length <= ABOUT_ME_MAX ? raw.aboutMe : "";
  const allowPersonalCredentialWhenActingAs = raw.allowPersonalCredentialWhenActingAs === true;
  const learnedRouting = raw.learnedRouting === true;
  return {
    features,
    browserProfiles,
    ...(disabledModels.length ? { disabledModels } : {}),
    ...(raw.toolTests ? { toolTests: savedToolTests(raw.toolTests) } : {}),
    ...(favoriteModels.length ? { favoriteModels } : {}),
    ...(Object.keys(harnessByProvider).length ? { harnessByProvider } : {}),
    ...(Object.keys(contextByProvider).length ? { contextByProvider } : {}),
    ...(Object.keys(accountSwitchByProvider).length ? { accountSwitchByProvider } : {}),
    ...(raw.summaryModel !== undefined ? { summaryModel: readSummaryModel(raw.summaryModel) } : {}),
    ...(modeModelsEmpty(modeModels) ? {} : { modeModels }),
    ...(pendingApprovalExpireDays !== undefined ? { pendingApprovalExpireDays } : {}),
    ...(ignoredApprovals.length ? { ignoredApprovals } : {}),
    ...(aboutMe ? { aboutMe } : {}),
    ...(raw.notebook && typeof raw.notebook === "object" && "name" in raw.notebook && typeof raw.notebook.name === "string"
      && "addedAt" in raw.notebook && typeof raw.notebook.addedAt === "number"
      ? { notebook: { name: raw.notebook.name, addedAt: raw.notebook.addedAt, failed: "failed" in raw.notebook && raw.notebook.failed === true } } : {}),
    ...(allowPersonalCredentialWhenActingAs ? { allowPersonalCredentialWhenActingAs: true } : {}),
    ...(learnedRouting ? { learnedRouting: true } : {}),
  };
}

function parseExpireDays(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 365) return undefined;
  return value as number;
}

export class PersonSettingsStore {
  private readonly dataDir: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
  }

  private path(principalId: string): string {
    return join(this.dataDir, "principals", principalId, PERSON_SETTINGS_FILE);
  }

  get(principalId: string): PersonSettings {
    const path = this.path(principalId);
    try {
      if (!existsSync(path) || lstatSync(path).isSymbolicLink()) return { features: {}, browserProfiles: [] };
      return parse(JSON.parse(readAtRestTextSync(path)));
    } catch {
      return { features: {}, browserProfiles: [] };
    }
  }

  /** D-20261130-003: a path a bot writes in its reply, or a file its tool wrote,
   * leads into the folders of the person that bot works for. In a shared room every
   * reader sees the path; whether they may also download the file is that person's
   * own choice (their Settings, no admin). D-20261202-010: on until they turn it off,
   * so nothing changes for anyone at the update. Their own clients are never
   * affected. A missing owner cannot share a citation (server/index-leaves/botFileGrant.ts
   * decides a bot that is gone and the person a conversation belongs to). */
  canReadBotCitation(ownerId: string | null | undefined, readerId: string | null): boolean {
    const owner = personSettingsPrincipal(ownerId);
    return Boolean(owner && (owner === personSettingsPrincipal(readerId) || this.get(owner).features.shareBotFiles !== false));
  }

  private save(principalId: string, next: PersonSettings): PersonSettings {
    const path = this.path(principalId);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw new PersonSettingsError("Your settings could not be saved. Try again.", 503);
    const clean = parse(next);
    writeFileAtomic(path, `${JSON.stringify(clean, null, 2)}\n`, { mode: 0o600 });
    return clean;
  }

  setNotebook(principalId: string, notebook?: PersonSettings["notebook"]): void {
    this.save(principalId, { ...this.get(principalId), notebook });
  }

  setIgnoredApproval(principalId: string, key: string, ignored: boolean): void {
    const current = this.get(principalId);
    const keys = new Set(current.ignoredApprovals);
    if (keys.has(key) === ignored) return;
    if (ignored) keys.add(key);
    else keys.delete(key);
    this.save(principalId, { ...current, ignoredApprovals: [...keys] });
  }

  /** A request that is no longer open leaves this person's ignored set. */
  dropAnsweredIgnored(principalId: string, openKeys: ReadonlySet<string>): void {
    const current = this.get(principalId);
    const had = current.ignoredApprovals ?? [];
    if (!had.length) return;
    const kept = had.filter((key) => openKeys.has(key));
    if (kept.length === had.length) return;
    const { ignoredApprovals: _, ...rest } = current;
    this.save(principalId, kept.length ? { ...rest, ignoredApprovals: kept } : rest);
  }

  /** Drop keys of requests that are no longer open, then return the open rows this person did not ignore. */
  visibleApprovals<T extends { key: string }>(principalId: string, rows: readonly T[]): T[] {
    this.dropAnsweredIgnored(principalId, new Set(rows.map((row) => row.key)));
    const hidden = new Set(this.get(principalId).ignoredApprovals ?? []);
    if (!hidden.size) return [...rows];
    return rows.filter((row) => !hidden.has(row.key));
  }

  /** `true`/`false` sets the person's own value; `null` follows the installation again. */
  setFeatures(principalId: string, changes: Record<string, unknown>): PersonSettings {
    const current = this.get(principalId);
    const features = { ...current.features };
    for (const [key, value] of Object.entries(changes)) {
      if (!isPersonalFeature(key)) throw new PersonSettingsError(`${key} is not one of your own settings.`);
      if (value === null) delete features[key];
      else if (typeof value === "boolean") features[key] = value;
      else throw new PersonSettingsError(`${key} must be true, false or null.`);
    }
    return this.save(principalId, { ...current, features });
  }

  /** 2026-10-30: the person's own model switches, the whole list. */
  setDisabledModels(principalId: string, list: unknown): PersonSettings {
    if (!Array.isArray(list)) throw new PersonSettingsError("disabledModels must be a list.");
    const current = this.get(principalId);
    const { disabledModels: _, ...rest } = current;
    const next = cleanDisabledModels(list);
    return this.save(principalId, { ...rest, ...(next.length ? { disabledModels: next } : {}) });
  }

  setToolTest(principalId: string, key: string, result: ToolTestResult): PersonSettings {
    const current = this.get(principalId);
    return this.save(principalId, { ...current, toolTests: { ...current.toolTests, [key]: result } });
  }

  /** #2050: the person's starred models, the whole list. */
  setFavoriteModels(principalId: string, list: unknown): PersonSettings {
    if (!Array.isArray(list)) throw new PersonSettingsError("favoriteModels must be a list.");
    const current = this.get(principalId);
    const { favoriteModels: _, ...rest } = current;
    const next = cleanFavoriteModels(list);
    return this.save(principalId, { ...rest, ...(next.length ? { favoriteModels: next } : {}) });
  }

  /** #4329 lot 5: the person's default engine per provider, the whole map. */
  setHarnessDefaults(principalId: string, map: unknown): PersonSettings {
    if (!map || typeof map !== "object" || Array.isArray(map)) throw new PersonSettingsError("harnessByProvider must be an object.");
    const current = this.get(principalId);
    const { harnessByProvider: _, ...rest } = current;
    const next = cleanHarnessDefaults(map);
    return this.save(principalId, { ...rest, ...(Object.keys(next).length ? { harnessByProvider: next } : {}) });
  }

  /** #4417: the person's default context size per provider, the whole map. */
  setContextDefaults(principalId: string, map: unknown): PersonSettings {
    if (!map || typeof map !== "object" || Array.isArray(map)) throw new PersonSettingsError("contextByProvider must be an object.");
    const current = this.get(principalId);
    const { contextByProvider: _, ...rest } = current;
    const next = cleanContextDefaults(map);
    return this.save(principalId, { ...rest, ...(Object.keys(next).length ? { contextByProvider: next } : {}) });
  }

  /** #5014: the person's account strategy per provider, the whole map. */
  setAccountSwitchDefaults(principalId: string, map: unknown): PersonSettings {
    if (!map || typeof map !== "object" || Array.isArray(map)) throw new PersonSettingsError("accountSwitchByProvider must be an object.");
    const current = this.get(principalId);
    const { accountSwitchByProvider: _, ...rest } = current;
    const next = cleanAccountSwitchDefaults(map);
    return this.save(principalId, { ...rest, ...(Object.keys(next).length ? { accountSwitchByProvider: next } : {}) });
  }

  setSummaryModel(principalId: string, summaryModel: SummaryChoice | null): PersonSettings {
    return this.save(principalId, { ...this.get(principalId), summaryModel });
  }

  /** M-20261125-074: the person's own modes, the whole setting (empty: the defaults). */
  setModeModels(principalId: string, value: unknown): PersonSettings {
    const current = this.get(principalId);
    const { modeModels: _, ...rest } = current;
    const next = cleanModeModels(value);
    return this.save(principalId, { ...rest, ...(modeModelsEmpty(next) ? {} : { modeModels: next }) });
  }

  /** #1940: personal override for pending approval age. `null` clears it
   * (follow org / env / default again). */
  setPendingApprovalExpireDays(principalId: string, days: unknown): PersonSettings {
    const current = this.get(principalId);
    const { pendingApprovalExpireDays: _, ...rest } = current;
    if (days === null || days === undefined) return this.save(principalId, rest);
    if (!Number.isInteger(days) || (days as number) < 0 || (days as number) > 365) {
      throw new PersonSettingsError("pendingApprovalExpireDays is a whole number from 0 to 365 (0 means never).");
    }
    return this.save(principalId, { ...rest, pendingApprovalExpireDays: days as number });
  }

  /** Learned routing for this person's accounts. Off drops the field. */
  setLearnedRouting(principalId: string, enabled: unknown): PersonSettings {
    if (typeof enabled !== "boolean") throw new PersonSettingsError("learnedRouting is true or false.");
    const current = this.get(principalId);
    const { learnedRouting: _, ...rest } = current;
    return this.save(principalId, { ...rest, ...(enabled ? { learnedRouting: true } : {}) });
  }

  /** #5180: Act as may use this person's own account or API key. */
  setAllowPersonalCredentialWhenActingAs(principalId: string, allowed: unknown): PersonSettings {
    if (typeof allowed !== "boolean") throw new PersonSettingsError("allowPersonalCredentialWhenActingAs is true or false.");
    const current = this.get(principalId);
    const { allowPersonalCredentialWhenActingAs: _, ...rest } = current;
    return this.save(principalId, { ...rest, ...(allowed ? { allowPersonalCredentialWhenActingAs: true } : {}) });
  }

  /** #3424: the person's own About me, the whole text ("" clears it). */
  setAboutMe(principalId: string, text: unknown): PersonSettings {
    if (typeof text !== "string") throw new PersonSettingsError("aboutMe must be text.");
    if (text.length > ABOUT_ME_MAX) throw new PersonSettingsError(`About me holds at most ${ABOUT_ME_MAX} characters.`);
    const current = this.get(principalId);
    const { aboutMe: _, ...rest } = current;
    return this.save(principalId, { ...rest, ...(text ? { aboutMe: text } : {}) });
  }

  /** The whole list: an entry with no id is a new profile; an id must be one
   * of the person's own already (never chosen by the caller). */
  setBrowserProfiles(principalId: string, list: unknown): PersonSettings {
    if (!Array.isArray(list)) throw new PersonSettingsError("browserProfiles must be a list.");
    if (list.length > MAX_PERSONAL_BROWSER_PROFILES) throw new PersonSettingsError(`At most ${MAX_PERSONAL_BROWSER_PROFILES} browser profiles.`);
    const current = this.get(principalId);
    const known = new Set(current.browserProfiles.map((profile) => profile.id));
    const next: PersonalBrowserProfile[] = [];
    for (const entry of list) {
      const name = cleanName((entry as { name?: unknown } | null)?.name);
      if (!name) throw new PersonSettingsError("A browser profile needs a name of 1 to 40 characters.");
      const id = (entry as { id?: unknown } | null)?.id;
      if (id === undefined || id === null || id === "") next.push({ id: newPersonalProfileId(), name });
      else if (typeof id === "string" && known.has(id) && !next.some((profile) => profile.id === id)) next.push({ id, name });
      else throw new PersonSettingsError("That browser profile is not one of yours.", 409);
    }
    return this.save(principalId, { ...current, browserProfiles: next });
  }
}
