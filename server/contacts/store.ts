// The contacts of one person (#10242, rules in shared/contacts.ts):
// `principals/<owner>/contacts.json`, mode 0600, one file per owner on a solo
// and on an organization server alike. Every call names the owner first and
// opens that owner's file only: a contact asked for by anyone else, an
// administrator included, is a contact that does not exist.
//
// A file that cannot be read as a whole (damaged, or written by a newer Sagax)
// is never rewritten and never read as "no contacts": reads and changes both
// refuse, so nobody loses a contact or a block, and nobody gains an access.
//
// Nothing here opens a route or a screen. The first lot that creates this store
// in the server also calls eraseOwner from the account deletion
// (server/index-leaves/erasePersonDataNow.ts).
import { lstatSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

import {
  BOT_SHARES,
  BOT_TO_BOT,
  CONTACT_LEVELS,
  DEVICE_LIST_REFUSALS,
  CONTACT_DEVICE_RULES,
  contactAccess,
  DEVICE_LIFE_RANGE,
  hasAccess,
  isActiveContact,
  isContactId,
  MODEL_HOURS,
  MODEL_SHARES,
  patchContactChoices,
  type BlockedStranger,
  type Contact,
  type ContactAccess,
  type ContactChoices,
  type ContactChoicesPatch,
  type ContactLevel,
  type ContactLevelChoices,
  type ContactDeviceRules,
  type DeviceListReceipt,
  type DevicesStanding,
} from "../../shared/contacts.ts";
import { writeFileAtomic } from "../atomic.ts";
import { AVATAR_VERSION_REGEX, isPrincipalId } from "../auth/principals.ts";
import { readAtRestTextSync } from "../encryption/content-at-rest.ts";
import { principalDir } from "../people/principal-dir.ts";
import { acceptDeviceLists, checkDevice, deviceDisputeSchema, knownDevicesSchema, receiptOf, type DeviceListAnswer } from "./device-list.ts";
import { devicesStanding, type DeviceVerdict } from "./device-rules.ts";

export const CONTACTS_FILE = "contacts.json";
const DAY_MS = 24 * 60 * 60 * 1000;

export type ContactErrorCode =
  | "invalid_owner"
  | "invalid_contact"
  | "not_found"
  | "already_contact"
  | "removed"
  | "blocked"
  | "store_unavailable";

const STATUS: Record<ContactErrorCode, number> = {
  invalid_owner: 400,
  invalid_contact: 400,
  not_found: 404,
  already_contact: 409,
  removed: 409,
  blocked: 409,
  store_unavailable: 503,
};

export class ContactError extends Error {
  readonly code: ContactErrorCode;
  readonly status: number;
  constructor(code: ContactErrorCode, message: string) {
    super(message);
    this.name = "ContactError";
    this.code = code;
    this.status = STATUS[code];
  }
}

const keyId = z.string().refine(isContactId);
// These two name the entries of a map: they start with a letter or a digit, so
// `__proto__` is never one.
const botId = z.string().regex(/^[A-Za-z0-9][\w-]{0,127}$/);
const modelRef = z.string().regex(/^[A-Za-z0-9][\w./:@+-]{0,299}$/);
const at = z.number().int().nonnegative();
/** A name chosen by the other side: one bounded line with something to see,
 * and no character that reorders the text around it. */
const label = z.string()
  .transform((text) => text.replace(/[\p{Cc}\s\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, " ").trim())
  .pipe(z.string().max(200).regex(/[\p{L}\p{N}\p{P}\p{S}]/u));

const level = z.enum(CONTACT_LEVELS);
// Unknown keys are dropped everywhere: a file or a caller cannot make a record
// keep a switch that hides a conversation from the owner, or an answering model.
const choices = z.object({
  bots: z.record(botId, z.enum(BOT_SHARES)).optional(),
  models: z.record(modelRef, z.enum(MODEL_SHARES)).optional(),
  modelHours: z.enum(MODEL_HOURS).optional(),
  botToBot: z.enum(BOT_TO_BOT).optional(),
  relay: z.boolean().optional(),
});
const choicesPatch = z.object({
  bots: z.record(botId, z.enum(BOT_SHARES).nullable()).optional(),
  models: z.record(modelRef, z.enum(MODEL_SHARES).nullable()).optional(),
  modelHours: z.enum(MODEL_HOURS).nullable().optional(),
  botToBot: z.enum(BOT_TO_BOT).nullable().optional(),
  relay: z.boolean().nullable().optional(),
});
const card = z.object({
  name: label,
  photo: z.string().regex(AVATAR_VERSION_REGEX).optional(),
  feminine: z.literal(true).optional(),
});
const origin = z.discriminatedUnion("via", [
  z.object({ via: z.literal("in_person") }),
  z.object({ via: z.literal("link") }),
  z.object({ via: z.literal("introduction"), by: keyId }),
]);
const offers = z.object({
  bots: z.array(z.object({ id: botId, name: label, share: z.enum(["talk", "copy"]) })).max(1000),
  models: z.array(z.object({ id: modelRef, name: label })).max(1000),
});
const receipt = z.object({
  version: at.optional(),
  id: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional(),
  refused: z.enum(DEVICE_LIST_REFUSALS).optional(),
  without: z.array(keyId).max(1000).optional(),
  sides: z.array(keyId).max(1000).optional(),
  sheets: z.array(z.object({ id: keyId, by: z.array(keyId).max(10).optional(), endsAt: at.optional(), endedBy: z.array(keyId).max(10).optional() })).max(1000).optional(),
  disputed: deviceDisputeSchema.optional(),
});
const deviceLife = at.min(DEVICE_LIFE_RANGE.min).max(DEVICE_LIFE_RANGE.max);
const contact = z.object({
  id: keyId,
  card,
  level,
  exceptions: choices,
  origin,
  addedAt: at,
  verifiedAt: at.optional(),
  lastSeenAt: at.optional(),
  offers: offers.optional(),
  devices: knownDevicesSchema.optional(),
  listReceipt: receipt.optional(),
  removedAt: at.optional(),
  blockedAt: at.optional(),
});
const stranger = z.object({ id: keyId, name: label, blockedAt: at });
const file = z.object({
  // 2: the devices of a contact, and the owner's delay. 3: what a device a contact forgot came in
  // by (KnownDevices.lines). A build that only knows an earlier one refuses the file rather than
  // drop them.
  version: z.union([z.literal(1), z.literal(2), z.literal(3)]).transform(() => 3 as const),
  levels: z.partialRecord(level, choices),
  /** Absent: what a new Sagax starts with (CONTACT_DEVICE_RULES). */
  deviceLifeMs: deviceLife.optional(),
  contacts: z.array(contact),
  blockedStrangers: z.array(stranger),
}).refine((value) => {
  const ids = [...value.contacts, ...value.blockedStrangers].map((entry) => entry.id);
  return new Set(ids).size === ids.length;
}, "a key id appears twice");

type ContactsFile = z.infer<typeof file>;

const newContact = contact.pick({ id: true, card: true, level: true, origin: true });
const announcement = z.object({ card: card.optional(), offers: offers.optional() });

export type NewContact = z.input<typeof newContact>;
export type ContactAnnouncement = z.input<typeof announcement>;

function checked<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ContactError("invalid_contact", "This contact information is not valid.");
  return parsed.data;
}

const unavailable = () => new ContactError("store_unavailable", "Your contacts could not be read. Nothing was changed.");
const notFound = () => new ContactError("not_found", "This contact does not exist.");

function assertNew(data: ContactsFile, wanted: NewContact): void {
  if (data.blockedStrangers.some((entry) => entry.id === wanted.id)) throw new ContactError("blocked", "You blocked this person.");
  const known = data.contacts.find((entry) => entry.id === wanted.id);
  if (known?.blockedAt !== undefined) throw new ContactError("blocked", "You blocked this person.");
  if (known?.removedAt !== undefined) throw new ContactError("removed", "You removed this contact. Restore it instead.");
  if (known) throw new ContactError("already_contact", "This person is already one of your contacts.");
}

export class ContactStore {
  private readonly dataDir: string;
  private readonly now: () => number;
  private readonly rules: ContactDeviceRules;

  constructor(dataDir: string, now: () => number = Date.now, rules: ContactDeviceRules = CONTACT_DEVICE_RULES) {
    this.dataDir = dataDir;
    this.now = now;
    this.rules = rules;
  }

  /** Every contact of this owner, removed and blocked ones included
   * (isActiveContact tells them apart). */
  list(ownerId: string): Contact[] {
    return this.read(ownerId).contacts;
  }

  get(ownerId: string, contactId: string): Contact | undefined {
    return this.read(ownerId).contacts.find((entry) => entry.id === contactId);
  }

  blockedStrangers(ownerId: string): BlockedStranger[] {
    return this.read(ownerId).blockedStrangers;
  }

  /** What this owner opens to each level. */
  levels(ownerId: string): ContactLevelChoices {
    return this.read(ownerId).levels;
  }

  /** What a key may do with this owner's things; null when it may do nothing:
   * unknown, removed, blocked, or somebody else's contact. */
  access(ownerId: string, contactId: string): ContactAccess | null {
    const data = this.read(ownerId);
    const found = data.contacts.find((entry) => entry.id === contactId);
    return found ? contactAccess(found, data.levels, this.rules) : null;
  }

  /** Check local eligibility before sending an offer or acceptance. */
  checkAdd(ownerId: string, input: NewContact): void {
    assertNew(this.read(ownerId), checked(newContact, input));
  }

  /** Keeps a new contact, with the access of its level at once
   * (D-20261224-036). Meeting in person is the comparison itself; a link or an
   * introduction stays marked to verify. A key the owner removed or blocked is
   * refused until they restore or unblock it. */
  add(ownerId: string, input: NewContact): Contact {
    const wanted = checked(newContact, input);
    return this.change(ownerId, (data) => {
      assertNew(data, wanted);
      const addedAt = this.now();
      const added: Contact = { ...wanted, exceptions: {}, addedAt, ...(wanted.origin.via === "in_person" ? { verifiedAt: addedAt } : {}) };
      data.contacts.push(added);
      return added;
    });
  }

  /** The owner compared the codes with this contact. */
  markVerified(ownerId: string, contactId: string): Contact {
    return this.edit(ownerId, contactId, (entry) => {
      if (!isActiveContact(entry)) return;
      entry.verifiedAt ??= this.now();
      // listReceiptFor now returns {} so the peer resends its list.
      // Keep their receipt for our list until they report their own reset.
      delete entry.devices;
    });
  }

  /** A new starting point; this contact's exceptions stay. */
  setLevel(ownerId: string, contactId: string, next: ContactLevel): Contact {
    const wanted = checked(level, next);
    return this.edit(ownerId, contactId, (entry) => { entry.level = wanted; });
  }

  /** Changes this contact only; null gives a choice back to the level. */
  setExceptions(ownerId: string, contactId: string, patch: ContactChoicesPatch): Contact {
    const wanted = checked(choicesPatch, patch);
    return this.edit(ownerId, contactId, (entry) => { entry.exceptions = patchContactChoices(entry.exceptions, wanted); });
  }

  /** Changes what a level opens, for every contact of that level. */
  setLevelChoices(ownerId: string, which: ContactLevel, patch: ContactChoicesPatch): ContactChoices {
    const name = checked(level, which);
    const wanted = checked(choicesPatch, patch);
    return this.change(ownerId, (data) => {
      const next = patchContactChoices(data.levels[name] ?? {}, wanted);
      data.levels[name] = next;
      return next;
    });
  }

  /** How long this owner accepts a contact's device that is not renewed, and
   * how long their contacts accept theirs (ContactDeviceRules.deviceLifeMs). */
  deviceLife(ownerId: string): number {
    return this.rulesOf(this.read(ownerId)).deviceLifeMs;
  }

  /** The owner's own delay, within DEVICE_LIFE_RANGE; null goes back to the
   * start. It counts at once for the lists already received, and never cuts
   * short a device's time to answer its removal (ANSWER_WINDOW_MS). */
  setDeviceLife(ownerId: string, wanted: number | null): number {
    const { min } = DEVICE_LIFE_RANGE;
    if (wanted !== null && !deviceLife.safeParse(wanted).success) throw new ContactError("invalid_contact", `Choose ${min / DAY_MS} days or more.`);
    return this.change(ownerId, (data) => {
      if (wanted === null) delete data.deviceLifeMs;
      else data.deviceLifeMs = wanted;
      return this.rulesOf(data).deviceLifeMs;
    });
  }

  /** The two apps reached each other; `input` is what the other one said about
   * its person and what it opens, when it said something. It only ever changes
   * what is shown: never the level, an exception, the verification or an
   * access. Ignored from a key that may do nothing. */
  noteAnnouncement(ownerId: string, contactId: string, input: ContactAnnouncement): Contact {
    const said = checked(announcement, input);
    return this.edit(ownerId, contactId, (entry) => {
      if (!isActiveContact(entry)) return;
      if (said.card) entry.card = said.card;
      if (said.offers) entry.offers = said.offers;
      entry.lastSeenAt = this.now();
    });
  }

  /** Reads the lists this contact sent (acceptDeviceLists) and keeps what
   * holds. receiptOf(answer) is what they are told. */
  noteDeviceLists(ownerId: string, contactId: string, offered: readonly unknown[]): DeviceListAnswer {
    const { known, rules } = this.withRules(ownerId, contactId);
    if (!known || !isActiveContact(known)) throw notFound();
    const answer = acceptDeviceLists(contactId, known.devices, offered, this.now(), rules);
    const kept = answer.known;
    if (kept && kept !== known.devices) this.edit(ownerId, contactId, (entry) => { entry.devices = kept; });
    return answer;
  }

  /** Send before choosing lists, even when neither side has sent a list yet. */
  listReceiptFor(ownerId: string, contactId: string): DeviceListReceipt {
    const contact = this.get(ownerId, contactId);
    if (!contact || !isActiveContact(contact)) throw notFound();
    const known = contact.devices;
    return known ? receiptOf({ ok: true, change: "up_to_date", known }) : {};
  }

  /** What this contact answered about the owner's own device list
   * (ContactKeyStore.listsFor reads it). Their last word replaces the one
   * before, so that a version the owner never made does not stay. */
  noteListReceipt(ownerId: string, contactId: string, said: DeviceListReceipt): Contact {
    const kept = checked(receipt, said);
    return this.edit(ownerId, contactId, (entry) => {
      if (isActiveContact(entry)) entry.listReceipt = kept;
    });
  }

  /** Whether a device may open the link as this contact: the contact has an
   * access at all (hasAccess), and the device is on their list, not expired,
   * not disputed. */
  checkDevice(ownerId: string, contactId: string, deviceId: string): DeviceVerdict {
    const { known, rules } = this.withRules(ownerId, contactId);
    if (!known?.devices || !hasAccess(known, rules)) return "not_listed";
    return checkDevice(known.devices, deviceId, this.now(), rules);
  }

  /** What the contact's card has to say about their devices: the sheets that can
   * take over, one that is ending, a dispute and what opened it, and that a
   * computer may renew itself alone. Undefined: no list was received yet. */
  devicesStanding(ownerId: string, contactId: string): DevicesStanding | undefined {
    const { known, rules } = this.withRules(ownerId, contactId);
    return known?.devices && devicesStanding(known.devices, this.now(), rules);
  }

  /** Closes every access at once and keeps the record. */
  remove(ownerId: string, contactId: string): Contact {
    return this.edit(ownerId, contactId, (entry) => { entry.removedAt ??= this.now(); });
  }

  /** Undoes remove: level and exceptions are as they were. A block stays. */
  restore(ownerId: string, contactId: string): Contact {
    return this.edit(ownerId, contactId, (entry) => { delete entry.removedAt; });
  }

  /** Refuses this key, contact or not. `name` is what a stranger called
   * themselves, for the owner's list; a contact keeps its card. */
  block(ownerId: string, input: { id: string; name: string }): void {
    const wanted = checked(stranger.omit({ blockedAt: true }), input);
    this.change(ownerId, (data) => {
      const known = data.contacts.find((entry) => entry.id === wanted.id);
      if (known) known.blockedAt ??= this.now();
      else if (!data.blockedStrangers.some((entry) => entry.id === wanted.id)) data.blockedStrangers.push({ ...wanted, blockedAt: this.now() });
    });
  }

  /** A contact is back to what it was before the block (still removed when it
   * was); a stranger is a stranger again and may ask. */
  unblock(ownerId: string, contactId: string): void {
    this.change(ownerId, (data) => {
      const known = data.contacts.find((entry) => entry.id === contactId);
      const strangers = data.blockedStrangers.filter((entry) => entry.id !== contactId);
      if (!known && strangers.length === data.blockedStrangers.length) throw notFound();
      if (known) delete known.blockedAt;
      data.blockedStrangers = strangers;
    });
  }

  /** The owner's account is deleted: their contacts go, damaged file included. */
  eraseOwner(ownerId: string): void {
    rmSync(this.path(ownerId), { force: true });
  }

  private rulesOf(data: ContactsFile): ContactDeviceRules {
    return data.deviceLifeMs === undefined ? this.rules : { ...this.rules, deviceLifeMs: data.deviceLifeMs };
  }

  private withRules(ownerId: string, contactId: string): { known?: Contact; rules: ContactDeviceRules } {
    const data = this.read(ownerId);
    return { known: data.contacts.find((entry) => entry.id === contactId), rules: this.rulesOf(data) };
  }

  private path(ownerId: string): string {
    // The store's exact form (lower case): two spellings never name one folder.
    if (!isPrincipalId(ownerId)) throw new ContactError("invalid_owner", "Contacts belong to a person.");
    return join(principalDir(this.dataDir, ownerId), CONTACTS_FILE);
  }

  private read(ownerId: string): ContactsFile {
    const path = this.path(ownerId);
    try {
      if (!lstatSync(path).isFile()) throw unavailable();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 3, levels: {}, contacts: [], blockedStrangers: [] };
      throw unavailable();
    }
    try {
      return file.parse(JSON.parse(readAtRestTextSync(path)));
    } catch {
      throw unavailable();
    }
  }

  private change<T>(ownerId: string, apply: (data: ContactsFile) => T): T {
    const data = this.read(ownerId);
    const result = apply(data);
    const path = this.path(ownerId);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileAtomic(path, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    return result;
  }

  private edit(ownerId: string, contactId: string, apply: (entry: Contact) => void): Contact {
    return this.change(ownerId, (data) => {
      const entry = data.contacts.find((candidate) => candidate.id === contactId);
      if (!entry) throw notFound();
      apply(entry);
      return entry;
    });
  }
}
