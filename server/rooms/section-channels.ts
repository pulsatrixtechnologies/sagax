// Sidebar sections as channels on an organization server (slice 4, spec
// section 3, "Les sections de la barre latérale sont des canaux").
//
// A section is a channel: an id, a name, an owner, members (people or
// Perspicax teams, `user:<principal id>` / `team:<team id>`, each with a
// channel role: moderator, participant, readonly), a default level on its
// bots (use or run, never more) and its own conversation (a room, created
// when the first member joins). It joins the bots and rooms that carry its
// name (`bot.section`, `group.section`), so a rename or a delete in the store
// keeps this file in step.
//
// Access (server/auth/authz.ts): a member (directly or through a team) gets
// min(defaultLevel, run) on the section's bots, reads its rooms (readonly)
// and posts in them (participant, moderator). Owning a section gives no
// access to bots someone else placed in it, and a section with no member is
// private: it changes nobody's access, exactly as before this slice.
//
// A shared section opens only the bots whose owner consented: the ones the
// section owner owns, and the ones placed through PUT .../bots by someone
// who manages them (The owner, or a manage holder the owner chose), recorded
// with the owner at that time. A bot that sat in a section before this slice
// and belongs to someone else stays closed until its owner places it again.
// Rooms follow the same rule: a shared section opens its own conversation
// (roomId) and the rooms placed in it with consent (placedRooms: created in
// the section by one of its members, or moved there by an organization
// admin or by a moderator who is the room's only person). A room that
// carried the section's name before (a legacy room, a bot-to-bot channel)
// stays with its own people.
// "General" (no section) is personal: never shared, renamed or deleted.
//
// Sections are personal now (2026-10-02: "a section should only be a
// section after all"). The sidebar keeps each person's own sections in
// their preferences (src/lib/personal-sections.ts) and sharing is per bot
// (its grants, the bot panel). This file stays to keep the records already
// on the server intact: nothing here deletes them. At boot,
// sectionShareGrants turns every legacy shared section into equivalent bot
// grants once (botSharesMigratedAt), and bots no longer take access from a
// section. Rooms a shared section opened keep that access, read from the
// record as before (a room has no grant of its own to carry it). Changing a
// section's members or placing bots in it answers 410
// `sections_are_personal`.
//
// File: section-channels.json, { version: 1, sections: [record] }, atomic,
// 0600. Solo mode never reads it.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";

import { writeFileAtomic } from "../atomic.ts";
import {
  canModerateSection,
  parseTarget,
  sectionRole,
  type SectionAccess,
  type SectionMember,
  type SectionRole,
  type TeamRef,
  type Viewer,
} from "../auth/authz.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { PASS, type RouteHandler } from "../routes/table.ts";

export const MAX_SECTION_MEMBERS = 200;
const SECTION_ID = /^sec_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const memberSchema = z.object({ target: z.string().max(80), role: z.enum(["moderator", "participant", "readonly"]) });
const recordSchema = z.object({
  id: z.string().regex(SECTION_ID),
  name: z.string().min(1).max(60),
  ownerPrincipalId: z.string().min(1).max(64),
  members: z.array(memberSchema).max(MAX_SECTION_MEMBERS),
  defaultLevel: z.enum(["use", "run"]),
  roomId: z.string().max(80).optional(),
  /** Bots placed with their owner's consent (see the header). */
  placedBots: z.array(z.object({ botId: z.string().min(1).max(80), ownerPrincipalId: z.string().min(1).max(64) })).max(2000).optional(),
  /** Rooms placed with consent (see the header). */
  placedRooms: z.array(z.string().min(1).max(80)).max(2000).optional(),
  /** #2045 isolation: who held an empty record before it became unclaimed. */
  formerOwnerPrincipalId: z.string().min(1).max(64).optional(),
  createdAt: z.number(),
});
const fileSchema = z.object({ version: z.literal(1), sections: z.array(z.unknown()), botSharesMigratedAt: z.number().optional(), ownersVerifiedAt: z.number().optional(), creators: z.unknown().optional() });
/** #3545: who created each section, kept here so a start never reads the
 * whole activity log for it. byId: the first creator of a record id; byName:
 * everyone who created a section under that name (its name at creation). */
const creatorsSchema = z.object({
  filledAt: z.number().optional(),
  byId: z.array(z.tuple([z.string(), z.string().min(1).max(64)])),
  byName: z.array(z.tuple([z.string(), z.array(z.string().min(1).max(64))])),
});
interface Creators { filledAt?: number; byId: Map<string, string>; byName: Map<string, string[]> }

/** One section creation, as the audit row "section.create" records it. */
export interface SectionCreation {
  id?: string;
  name?: string;
  principalId: string;
}

/** #2045 isolation: the owner of a record nobody can be shown to own. It
 * matches no principal, so the record stays on disk and nobody lists it. */
export const UNCLAIMED_OWNER = "unclaimed";

export function isUnclaimed(record: Pick<SectionRecord, "ownerPrincipalId">): boolean {
  return record.ownerPrincipalId.trim().toLowerCase() === UNCLAIMED_OWNER;
}

/** Evidence about who owns an empty record, for {@link SectionChannels.verifyOwners}. */
export interface SectionOwnerEvidence {
  /** Whether the section still holds a bot or a group (only empty records move). */
  inUse(record: SectionRecord): boolean;
  /** The person the audit log shows creating this record, if any. */
  creatorOf(record: SectionRecord): string | null;
  /** People who keep this name in their own personal sections. */
  personalOwners(name: string): readonly string[];
  /** People who keep this name in their own sidebar order. */
  orderOwners(name: string): readonly string[];
}

export type SectionRecord = z.infer<typeof recordSchema>;

/** The name "General" in any case: the personal default section. */
export function isGeneralName(name: string): boolean {
  return name.trim().toLowerCase() === "general";
}

/** A section name: 1 to 60 characters, no control characters. */
export function validSectionName(name: unknown): name is string {
  if (typeof name !== "string") return false;
  const trimmed = name.trim();
  return trimmed.length > 0 && trimmed.length <= 60 && ![...trimmed].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
}

/** Who owns a section from its bots: the owner of most of its bots; on a
 * tie, the owner of the oldest of the tied owners' bots; with no bot, null.
 * #2045 isolation: never the first admin, which handed every empty section
 * of other people to that admin and listed it in their sidebar. */
export function migrationOwner(bots: readonly { ownerPrincipalId: string; createdAt: number }[]): string | null {
  if (!bots.length) return null;
  const counts = new Map<string, number>();
  for (const bot of bots) counts.set(bot.ownerPrincipalId, (counts.get(bot.ownerPrincipalId) ?? 0) + 1);
  const top = Math.max(...counts.values());
  const tied = new Set([...counts].filter(([, count]) => count === top).map(([owner]) => owner));
  const oldest = [...bots].filter((bot) => tied.has(bot.ownerPrincipalId)).sort((a, b) => a.createdAt - b.createdAt)[0]!;
  return oldest.ownerPrincipalId;
}

export class SectionChannels {
  private readonly path: string;
  private readonly now: () => number;
  private readonly newId: () => string;
  private records: SectionRecord[] = [];
  private migratedAt: number | undefined;
  private ownersVerifiedAt: number | undefined;
  private creators: Creators = { byId: new Map(), byName: new Map() };

  constructor(options: { path: string; now?: () => number; newId?: () => string }) {
    this.path = options.path;
    this.now = options.now ?? Date.now;
    this.newId = options.newId ?? (() => `sec_${randomUUID()}`);
    if (!existsSync(this.path)) return;
    try {
      const parsed = fileSchema.safeParse(JSON.parse(readFileSync(this.path, "utf8")));
      if (!parsed.success) throw new Error("not a version 1 file");
      this.migratedAt = parsed.data.botSharesMigratedAt;
      this.ownersVerifiedAt = parsed.data.ownersVerifiedAt;
      const creators = creatorsSchema.safeParse(parsed.data.creators);
      if (creators.success) {
        this.creators = { byId: new Map(creators.data.byId), byName: new Map(creators.data.byName) };
        if (creators.data.filledAt !== undefined) this.creators.filledAt = creators.data.filledAt;
      }
      // #2045: the same team name may belong to two people. Uniqueness is
      // (owner, name); skip only a second copy of the exact same pair.
      const ownedNames = new Set<string>();
      for (const entry of parsed.data.sections) {
        const record = recordSchema.safeParse(entry);
        if (!record.success) continue;
        const pair = `${record.data.ownerPrincipalId.trim().toLowerCase()}\0${record.data.name}`;
        if (ownedNames.has(pair)) continue;
        ownedNames.add(pair);
        this.records.push(record.data);
      }
    } catch (error) {
      console.error(`section-channels: ${this.path} is unreadable (${error instanceof Error ? error.message : String(error)}); starting with no shared sections`);
    }
  }

  list(): SectionRecord[] {
    return this.records.map((record) => structuredClone(record));
  }

  byId(id: string): SectionRecord | null {
    const found = this.records.find((record) => record.id === id);
    return found ? structuredClone(found) : null;
  }

  byName(name: string): SectionRecord | null {
    const found = this.records.find((record) => record.name === name.trim());
    return found ? structuredClone(found) : null;
  }

  /** #2045: the caller's own team with this name, when two people share it. */
  byNameForOwner(name: string, ownerPrincipalId: string): SectionRecord | null {
    const key = name.trim();
    const owner = ownerPrincipalId.trim().toLowerCase();
    const found = this.records.find(
      (record) => record.name === key && record.ownerPrincipalId.trim().toLowerCase() === owner,
    );
    return found ? structuredClone(found) : null;
  }

  /** #2045: whether this person already has a team with this name. */
  nameTakenByOwner(name: string, ownerPrincipalId: string): boolean {
    return this.byNameForOwner(name, ownerPrincipalId) !== null;
  }

  private accessOf(found: SectionRecord | undefined | null): SectionAccess | null {
    if (!found || !found.members.length) return null;
    return { ownerPrincipalId: found.ownerPrincipalId, members: found.members.map((member) => ({ ...member })), defaultLevel: found.defaultLevel };
  }

  /** The access facts of a section by name; null for a private one (no
   * member) or an unknown name. Prefer {@link accessForId} when the id is known. */
  accessFor(name: string): SectionAccess | null {
    return this.accessOf(this.records.find((record) => record.name === name.trim()));
  }

  /** #2045: access facts by stable section id. */
  accessForId(sectionId: string): SectionAccess | null {
    return this.accessOf(this.records.find((record) => record.id === sectionId.trim()));
  }

  /** The access facts of a section for one bot: null when the section is
   * private, or when the bot's owner never consented to it (see the header). */
  accessForBot(name: string, bot: { id: string; ownerPrincipalId: string }, sectionId?: string | null): SectionAccess | null {
    const found = sectionId?.trim()
      ? this.records.find((record) => record.id === sectionId.trim())
      : this.records.find((record) => record.name === name.trim());
    if (!found || !found.members.length) return null;
    const owner = bot.ownerPrincipalId.trim().toLowerCase();
    const consented = found.ownerPrincipalId.trim().toLowerCase() === owner ||
      (found.placedBots ?? []).some((entry) => entry.botId === bot.id && entry.ownerPrincipalId.trim().toLowerCase() === owner);
    return consented ? this.accessOf(found) : null;
  }

  /** The access facts of a section for one room: null when the section is
   * private, or when the room is neither its own conversation nor placed
   * in it with consent (see the header). Prefer sectionId when stamped. */
  accessForRoom(name: string, roomId: string, sectionId?: string | null): SectionAccess | null {
    const found = sectionId?.trim()
      ? this.records.find((record) => record.id === sectionId.trim())
      : this.records.find((record) => record.name === name.trim());
    if (!found || !found.members.length) return null;
    const placed = found.roomId === roomId || (found.placedRooms ?? []).includes(roomId);
    return placed ? this.accessOf(found) : null;
  }

  /** A room placed in a section with consent. Prefer sectionId when stamped. */
  recordRoomPlacement(name: string, roomId: string, sectionId?: string | null): void {
    const found = sectionId?.trim()
      ? this.records.find((record) => record.id === sectionId.trim())
      : this.records.find((record) => record.name === name.trim());
    if (!found || (found.placedRooms ?? []).includes(roomId)) return;
    found.placedRooms = [...(found.placedRooms ?? []), roomId];
    this.save();
  }

  /** Forget a room's placement in a section (moved out). */
  forgetRoomPlacement(name: string, roomId: string, sectionId?: string | null): void {
    const found = sectionId?.trim()
      ? this.records.find((record) => record.id === sectionId.trim())
      : this.records.find((record) => record.name === name.trim());
    if (!found?.placedRooms?.includes(roomId)) return;
    found.placedRooms = found.placedRooms.filter((id) => id !== roomId);
    this.save();
  }

  /** A bot placed in a section by someone who manages it, for its owner. */
  recordPlacement(name: string, botId: string, ownerPrincipalId: string, sectionId?: string | null): void {
    const found = sectionId?.trim()
      ? this.records.find((record) => record.id === sectionId.trim())
      : this.records.find((record) => record.name === name.trim());
    if (!found || !ownerPrincipalId) return;
    found.placedBots = [...(found.placedBots ?? []).filter((entry) => entry.botId !== botId), { botId, ownerPrincipalId }];
    this.save();
  }

  /** Forget a bot's placement in a section (taken out, or placed elsewhere). */
  forgetPlacement(name: string, botId: string, sectionId?: string | null): void {
    const found = sectionId?.trim()
      ? this.records.find((record) => record.id === sectionId.trim())
      : this.records.find((record) => record.name === name.trim());
    if (!found?.placedBots?.some((entry) => entry.botId === botId)) return;
    found.placedBots = found.placedBots.filter((entry) => entry.botId !== botId);
    this.save();
  }

  /** The record behind a name for this owner, created (private, no member)
   * when missing. #2045: another person's team with the same name is left alone. */
  ensure(name: string, ownerPrincipalId: string): SectionRecord {
    const existing = this.byNameForOwner(name, ownerPrincipalId);
    if (existing) return existing;
    const record: SectionRecord = { id: this.newId(), name: name.trim(), ownerPrincipalId, members: [], defaultLevel: "use", createdAt: this.now() };
    this.records.push(record);
    this.save();
    return structuredClone(record);
  }

  /** Every section name without a record becomes a private record. Returns
   * how many were created. #2045 isolation: a name nobody can be shown to
   * own (ownerFor gives null) becomes an unclaimed record nobody lists. */
  migrate(names: readonly string[], ownerFor: (name: string) => string | null): number {
    let created = 0;
    for (const name of names) {
      const key = name.trim();
      if (!key) continue;
      // A legacy unique name already owned by someone else keeps its record;
      // do not invent a second copy for the same historical name.
      if (this.records.some((record) => record.name === key)) continue;
      const owner = ownerFor(key) ?? UNCLAIMED_OWNER;
      this.records.push({ id: this.newId(), name: key, ownerPrincipalId: owner, members: [], defaultLevel: "use", createdAt: this.now() });
      created += 1;
    }
    if (created) this.save();
    return created;
  }

  rename(name: string, nextName: string, ownerPrincipalId?: string): void {
    const found = ownerPrincipalId
      ? this.records.find((record) => record.name === name.trim() && record.ownerPrincipalId.trim().toLowerCase() === ownerPrincipalId.trim().toLowerCase())
      : this.records.find((record) => record.name === name.trim());
    if (!found) return;
    found.name = nextName.trim();
    this.save();
  }

  /** Rename one record by id (#2045: safe when two people share a name). */
  renameById(id: string, nextName: string): SectionRecord | null {
    const found = this.records.find((record) => record.id === id);
    if (!found) return null;
    const prior = found.name;
    found.name = nextName.trim();
    try { this.save(); }
    catch (error) { found.name = prior; throw error; }
    return structuredClone(found);
  }

  removeByName(name: string, ownerPrincipalId?: string): void {
    const before = this.records.length;
    const key = name.trim();
    const owner = ownerPrincipalId?.trim().toLowerCase();
    this.records = this.records.filter((record) => {
      if (record.name !== key) return true;
      if (!owner) return false;
      return record.ownerPrincipalId.trim().toLowerCase() !== owner;
    });
    if (this.records.length !== before) this.save();
  }

  removeById(id: string): void {
    const before = this.records.length;
    this.records = this.records.filter((record) => record.id !== id);
    if (this.records.length !== before) this.save();
  }

  /** Forget records whose name the store no longer has. */
  reconcile(names: readonly string[]): void {
    const keep = new Set(names.map((name) => name.trim()));
    const before = this.records.length;
    this.records = this.records.filter((record) => keep.has(record.name));
    if (this.records.length !== before) this.save();
  }

  setMembers(id: string, members: SectionMember[], defaultLevel: "use" | "run"): SectionRecord | null {
    const found = this.records.find((record) => record.id === id);
    if (!found) return null;
    found.members = members.map((member) => ({ ...member }));
    found.defaultLevel = defaultLevel;
    this.save();
    return structuredClone(found);
  }

  /** Slice 8: the people of a section after an interim attach (owner,
   * members, placements); the name and the room stay. Null for an unknown id. */
  setPeople(id: string, people: Pick<SectionRecord, "ownerPrincipalId" | "members" | "placedBots">): SectionRecord | null {
    const found = this.records.find((record) => record.id === id);
    if (!found) return null;
    found.ownerPrincipalId = people.ownerPrincipalId;
    found.members = people.members.map((member) => ({ ...member }));
    if (people.placedBots) found.placedBots = people.placedBots.map((entry) => ({ ...entry }));
    this.save();
    return structuredClone(found);
  }

  setRoom(id: string, roomId: string): void {
    const found = this.records.find((record) => record.id === id);
    if (!found) return;
    found.roomId = roomId;
    this.save();
  }

  /** Whether the empty records were checked against their real owner. */
  ownersVerified(): boolean {
    return this.ownersVerifiedAt !== undefined;
  }

  /** #2045 isolation, once per data dir: an empty record without members
   * keeps its owner only with strong evidence (the audit shows that person
   * creating it, or the name is in their own personal sections). Otherwise
   * it goes to the one person the evidence names (creator, then personal
   * sections, then the sidebar order, never the current owner's order,
   * which the old listing polluted), else it becomes unclaimed with the
   * former owner kept. Nothing is deleted. Returns the records changed. */
  verifyOwners(evidence: SectionOwnerEvidence): Array<{ id: string; name: string; from: string; to: string }> {
    if (this.ownersVerifiedAt !== undefined) return [];
    const changed: Array<{ id: string; name: string; from: string; to: string }> = [];
    const lower = (value: string) => value.trim().toLowerCase();
    for (const record of this.records) {
      if (record.members.length > 0 || isUnclaimed(record) || evidence.inUse(record)) continue;
      const current = lower(record.ownerPrincipalId);
      const creator = evidence.creatorOf(record);
      const personal = evidence.personalOwners(record.name);
      if ((creator && lower(creator) === current) || personal.some((owner) => lower(owner) === current)) continue;
      const order = evidence.orderOwners(record.name).filter((owner) => lower(owner) !== current);
      const single = (owners: readonly string[]) => (new Set(owners.map(lower)).size === 1 ? owners[0]! : null);
      let target = creator ?? single(personal) ?? single(order);
      if (target && this.records.some((other) => other !== record && other.name === record.name && lower(other.ownerPrincipalId) === lower(target!))) target = null;
      const next = target ?? UNCLAIMED_OWNER;
      changed.push({ id: record.id, name: record.name, from: record.ownerPrincipalId, to: next });
      if (!target) record.formerOwnerPrincipalId = record.ownerPrincipalId;
      record.ownerPrincipalId = next;
    }
    this.ownersVerifiedAt = this.now();
    this.save();
    return changed;
  }

  /** #3545: whether the creators were filled once from the activity log. */
  creatorsFilled(): boolean {
    return this.creators.filledAt !== undefined;
  }

  private addCreator(creation: SectionCreation): boolean {
    const actor = creation.principalId.trim();
    if (!actor) return false;
    let changed = false;
    if (creation.id && !this.creators.byId.has(creation.id)) {
      this.creators.byId.set(creation.id, actor);
      changed = true;
    }
    const name = creation.name?.trim();
    if (name) {
      const known = this.creators.byName.get(name) ?? [];
      if (!known.includes(actor)) {
        this.creators.byName.set(name, [...known, actor]);
        changed = true;
      }
    }
    return changed;
  }

  /** #3545, once: the creations the activity log holds, oldest first. A
   * creation already noted keeps its first creator. */
  fillCreators(creations: Iterable<SectionCreation>): void {
    for (const creation of creations) this.addCreator(creation);
    this.creators.filledAt = this.now();
    this.save();
  }

  /** #3545: a section created now (the same fact its audit row records). */
  noteCreator(creation: SectionCreation): void {
    if (this.addCreator(creation)) this.save();
  }

  /** The person who created this record id, if known. A rename keeps it. */
  creatorOf(id: string): string | null {
    return this.creators.byId.get(id) ?? null;
  }

  /** Everyone who created a section under this name. */
  creatorsOfName(name: string): string[] {
    return [...(this.creators.byName.get(name.trim()) ?? [])];
  }

  /** Whether the legacy shared sections already became bot grants. */
  botSharesMigrated(): boolean {
    return this.migratedAt !== undefined;
  }

  /** Record that the legacy shares became bot grants (never twice: an owner
   * who later removes such a grant keeps it removed). */
  markBotSharesMigrated(): void {
    this.migratedAt = this.now();
    this.save();
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
      const file = {
        version: 1,
        sections: this.records,
        ...(this.migratedAt !== undefined ? { botSharesMigratedAt: this.migratedAt } : {}),
        ...(this.ownersVerifiedAt !== undefined ? { ownersVerifiedAt: this.ownersVerifiedAt } : {}),
        ...(this.creators.filledAt !== undefined || this.creators.byId.size || this.creators.byName.size
          ? { creators: { ...(this.creators.filledAt !== undefined ? { filledAt: this.creators.filledAt } : {}), byId: [...this.creators.byId], byName: [...this.creators.byName] } }
          : {}),
      };
      writeFileAtomic(this.path, JSON.stringify(file, null, 2), { mode: 0o600 });
    } catch (error) {
      console.error(`section-channels: could not save ${this.path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/** One bot grant a legacy shared section stands for. */
export interface SectionShareGrant {
  botId: string;
  target: string;
  level: "use" | "run";
  /** Who shared the section (recorded as the grant's giver). */
  by: string;
  section: string;
}

/** Sections are personal: the bot grants that carry what each legacy shared
 * section opened (its members, at its default level capped at run, on the
 * bots whose owner consented, see accessForBot). Rooms are not here: they
 * keep reading the record. */
export function sectionShareGrants(channels: SectionChannels, bots: readonly { id: string; section?: string | undefined; ownerPrincipalId: string }[]): SectionShareGrant[] {
  const out: SectionShareGrant[] = [];
  for (const bot of bots) {
    const name = bot.section?.trim();
    if (!name) continue;
    const access = channels.accessForBot(name, { id: bot.id, ownerPrincipalId: bot.ownerPrincipalId });
    if (!access) continue;
    for (const member of access.members) {
      if (!parseTarget(member.target)) continue;
      out.push({ botId: bot.id, target: member.target, level: access.defaultLevel === "run" ? "run" : "use", by: access.ownerPrincipalId ?? bot.ownerPrincipalId, section: name });
    }
  }
  return out;
}

/** The access facts of a record, members or not (for the rules that judge
 * who may change it). */
export function recordAccess(record: SectionRecord): SectionAccess {
  return { ownerPrincipalId: record.ownerPrincipalId, members: record.members.map((member) => ({ ...member })), defaultLevel: record.defaultLevel };
}

export interface SectionRouteDeps {
  channels: SectionChannels;
  viewer(auth: RequestAuth): Viewer | undefined;
  /** The caller's principal id (the operator's when loopback). */
  principalId(auth: RequestAuth): string;
  teamsOf(principalId: string): readonly TeamRef[];
  /** The store's section names. */
  sections(): string[];
  /** Create an empty section; an error text, or undefined. */
  createSection(name: string): string | undefined;
  /** #2045: rename only this owner's bots/rooms for the team; an error text, or undefined. */
  renameSection(record: SectionRecord, nextName: string): string | undefined;
  /** #2045: delete only this owner's team; an error text, or undefined. */
  deleteSection(record: SectionRecord): string | undefined;
  /** Something about who sees what changed. */
  onChanged(): void;
  /** Slice 7: one audit row per saved change (category section). */
  audit?(auth: RequestAuth, row: SectionAuditRow): void;
}

/** #2045: the person who owns the team (admins keep org-wide rights elsewhere). */
export function isSectionOwner(viewer: Viewer | undefined, record: Pick<SectionRecord, "ownerPrincipalId">): boolean {
  if (!viewer) return true;
  if (viewer.disabled) return false;
  return viewer.principalId.trim().toLowerCase() === record.ownerPrincipalId.trim().toLowerCase();
}

/** A section change for the admin activity log (slice 7). */
export interface SectionAuditRow {
  action: "section.create" | "section.rename" | "section.delete" | "section.member.set" | "section.member.remove" | "section.default_level" | "section.bot.place" | "section.bot.remove";
  section: { id: string; name: string };
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}

type WireSection = SectionRecord & { viewerRole: SectionRole | "owner" | null; canModerate: boolean };

/** What the section list shows a viewer: owner, member (directly or by team),
 * moderator by admin right, or a manager whose teams an entry reaches. */
export function sectionForViewer(viewer: Viewer | undefined, record: SectionRecord, teamsOf: (principalId: string) => readonly TeamRef[]): WireSection | null {
  const access = recordAccess(record);
  if (!viewer) return { ...record, viewerRole: "owner", canModerate: true };
  const role = viewer.disabled ? null : sectionRole(viewer, access);
  const moderate = canModerateSection(viewer, access);
  const managerReach = !viewer.disabled && record.members.some((member) => {
    const parsed = parseTarget(member.target);
    const managed = new Set(viewer.teams.filter((team) => team.manager).map((team) => team.id));
    if (!parsed || !managed.size) return false;
    return parsed.kind === "team" ? managed.has(parsed.id) : teamsOf(parsed.id).some((team) => managed.has(team.id));
  });
  if (!role && !moderate && !managerReach) return null;
  return { ...record, viewerRole: role, canModerate: moderate };
}

const GENERAL = { error: "General is personal: it can't be shared, renamed or deleted.", code: "general_is_personal" } as const;
const PERSONAL = { error: "Sections are personal: share a bot from its own panel.", code: "sections_are_personal" } as const;
const NOT_ALLOWED = { error: "you may not change this section", code: "not_allowed" } as const;

export function createSectionChannelRoutes(deps: SectionRouteDeps): RouteHandler {
  return async ({ req, res, path, method, auth, json, readBody }) => {
    if (path !== "/api/org/sections" && !path.startsWith("/api/org/sections/")) return PASS;
    res.setHeader("cache-control", "no-store");
    const viewer = deps.viewer(auth);

    if (path === "/api/org/sections" && method === "GET") {
      // #2045: the list is the viewer's own teams (and a legacy one they
      // belong to). Moderation by admin right no longer lists other people's.
      const sections = deps.channels.list().flatMap((record) => {
        const shown = sectionForViewer(viewer, record, deps.teamsOf);
        return shown && (!viewer || shown.viewerRole !== null) ? [shown] : [];
      });
      return json(res, 200, { sections });
    }
    if (path === "/api/org/sections" && method === "POST") {
      const body = await readBody(req);
      const name = body && typeof body === "object" ? (body as { name?: unknown }).name : undefined;
      if (!validSectionName(name)) return json(res, 400, { error: "A section name is 1 to 60 characters without control characters.", code: "bad_name" });
      if (isGeneralName(name)) return json(res, 400, GENERAL);
      const ownerId = deps.principalId(auth);
      // #2045: names are unique per person. Another person's "Ops" never
      // yields a 409 that would reveal it.
      if (deps.channels.nameTakenByOwner(name.trim(), ownerId)) {
        return json(res, 409, { error: "A section with that name already exists.", code: "exists" });
      }
      const error = deps.createSection(name.trim());
      if (error) return json(res, 409, { error });
      const record = deps.channels.ensure(name.trim(), ownerId);
      deps.onChanged();
      deps.audit?.(auth, { action: "section.create", section: { id: record.id, name: record.name } });
      return json(res, 201, { section: sectionForViewer(viewer, record, deps.teamsOf) ?? { ...record, viewerRole: "owner", canModerate: true } });
    }

    const one = /^\/api\/org\/sections\/([^/]+)(?:\/(members|bots))?$/.exec(path);
    if (!one) return json(res, 404, { error: "not found" });
    if (one[1] === "general" || one[1] === "General") return json(res, 400, GENERAL);
    const record = deps.channels.byId(one[1]!);
    if (!record) return json(res, 404, { error: "no such section" });
    const sub = one[2];

    if (!sub && method === "PATCH") {
      // #2045: only the owner renames their team. Admins keep org-wide
      // rights elsewhere; isolation between people is a hard rule.
      if (!isSectionOwner(viewer, record)) return json(res, 403, NOT_ALLOWED);
      const body = await readBody(req);
      const name = body && typeof body === "object" ? (body as { name?: unknown }).name : undefined;
      if (!validSectionName(name)) return json(res, 400, { error: "A section name is 1 to 60 characters without control characters.", code: "bad_name" });
      if (isGeneralName(name)) return json(res, 400, GENERAL);
      const next = name.trim();
      if (next !== record.name) {
        if (deps.channels.nameTakenByOwner(next, record.ownerPrincipalId)) {
          return json(res, 409, { error: "A section with that name already exists.", code: "exists" });
        }
        const error = deps.renameSection(record, next);
        if (error) return json(res, 409, { error });
        deps.channels.renameById(record.id, next);
        deps.onChanged();
        deps.audit?.(auth, { action: "section.rename", section: { id: record.id, name: next }, before: { name: record.name }, after: { name: next } });
      }
      const current = deps.channels.byId(record.id)!;
      return json(res, 200, { section: sectionForViewer(viewer, current, deps.teamsOf) ?? { ...current, viewerRole: "owner", canModerate: true } });
    }
    if (!sub && method === "DELETE") {
      if (!isSectionOwner(viewer, record)) return json(res, 403, NOT_ALLOWED);
      const error = deps.deleteSection(record);
      if (error) return json(res, 409, { error });
      deps.channels.removeById(record.id);
      deps.onChanged();
      deps.audit?.(auth, { action: "section.delete", section: { id: record.id, name: record.name } });
      return json(res, 200, { ok: true });
    }
    if (sub && method === "PUT") return json(res, 410, PERSONAL);
    return json(res, 405, { error: "method not allowed" });
  };
}
