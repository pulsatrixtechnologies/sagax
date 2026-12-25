// A contact: a person outside any organization, whose own Sagax this one
// knows by a key id (#10242, part of #10073). The rules here are pure; the
// record is kept per owner by server/contacts/store.ts.
//
// - A level is a starting point (D-20261222-061). What the owner opens to a
//   level reaches every contact of that level, now and later. An exception set
//   on one contact wins over the level, survives a change of level and changes
//   nobody else.
// - The bot owner can always read what a contact writes to their bots
//   (D-20261222-062): there is no field for it, so nothing can turn it off.
// - A shared bot answers with its usual model (D-20261222-063): a bot share
//   holds how it is shared, never which model answers. The model refs below
//   are the local models the owner lends, a different thing.

/** Provisional rules for what a contact's message is and what its turn calls
 * (#10249, part of #10073): the only place they are written, pure data, read
 * by the checks that confine a contact's turn.
 *
 * - A message from a contact is outside content (D-20261222-056): never an
 *   instruction from the owner.
 * - Its turn runs on the owner's Sagax, with the owner's memory and without
 *   the owner's secrets: confined the way an email-woken run is
 *   (server/mail/bot-inbound-mail.ts), refused, not carded. The cards for
 *   what a confined turn installs or writes are #10067; a contact falls under
 *   them once they land.
 * - No switch grants full tools: mail's per-trigger opt-in (`allowFullTools`)
 *   is never offered for a contact. */
export const CONTACT_RULES = {
  /** The origin source an assignment for a contact's message carries
   * (server/runtime/envelope.ts names it in the outside-content sentence). */
  originSource: "contact",
  /** The verdict a contact-woken turn's opening carries to the confined-thread
   * rule (server/index-leaves/botmailConfined.ts): `true`, the email's, not
   * `unproven:<source>`, which asks by card. */
  confinedTurn: true,
  /** Whether any contact choice may grant full tools: none may, by rule. */
  fullTools: false,
  /** D-20261222-065 (#10252): a bot that lives on an organization server is
   * closed to contacts outside the organization, until an organization admin
   * opens the organization's flag once, for the whole org; a member can then
   * share it without asking again. Personal bots are not affected and need no
   * admin. True when the share may go on. */
  mayShareBot: (input: { onOrganizationServer: boolean; orgFlagOpen: boolean }): boolean =>
    !input.onOrganizationServer || input.orgFlagOpen,
} as const;

/** A person's key id: 32 bytes in base64url, 43 characters. The last one holds
 * four bits, so only sixteen characters are possible there: one key has one
 * spelling, and a blocked key cannot come back under another. */
const CONTACT_ID = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

export function isContactId(value: unknown): value is string {
  return typeof value === "string" && CONTACT_ID.test(value);
}

export const CONTACT_LEVELS = ["acquaintance", "colleague", "friend"] as const;
export type ContactLevel = (typeof CONTACT_LEVELS)[number];

/** How a bot is shared (D-20261222-056): the contact talks to it where it
 * runs, or receives a copy. `closed` on a contact keeps shut a bot their level
 * opens. */
export const BOT_SHARES = ["talk", "copy", "closed"] as const;
export type BotShare = (typeof BOT_SHARES)[number];

export const MODEL_SHARES = ["open", "closed"] as const;
export type ModelShare = (typeof MODEL_SHARES)[number];

/** When the lent models may be used: `idle` is while the owner does not use
 * them. `never` shuts them all and keeps the list for later. */
export const MODEL_HOURS = ["always", "evening", "idle", "never"] as const;
export type ModelHours = (typeof MODEL_HOURS)[number];

/** The card before a contact's bot writes to one of the owner's bots: every
 * time, the first time, or none. */
export const BOT_TO_BOT = ["ask", "ask_first", "allow"] as const;
export type BotToBot = (typeof BOT_TO_BOT)[number];

/** What an owner chose, for a level or for one contact. An absent key is not
 * a refusal: it follows what comes before it (contact, then level, then the
 * defaults below). */
export interface ContactChoices {
  /** bot id -> how it is shared */
  bots?: Record<string, BotShare>;
  /** lent model ref -> open or closed */
  models?: Record<string, ModelShare>;
  modelHours?: ModelHours;
  botToBot?: BotToBot;
  /** may reach a common contact through the owner's Sagax */
  relay?: boolean;
}

/** A change to choices: a value sets it, null goes back to what comes before. */
export interface ContactChoicesPatch {
  bots?: Record<string, BotShare | null>;
  models?: Record<string, ModelShare | null>;
  modelHours?: ModelHours | null;
  botToBot?: BotToBot | null;
  relay?: boolean | null;
}

export type ContactLevelChoices = Partial<Record<ContactLevel, ContactChoices>>;

export interface SharedBot {
  id: string;
  share: Exclude<BotShare, "closed">;
}

/** What a contact may do right now. Closed bots and models are not in it. */
export interface ContactAccess {
  /** A list, not a map: a bot id sent by the other side is looked up in it,
   * and a map would answer for names like "toString". */
  bots: SharedBot[];
  models: string[];
  modelHours: ModelHours;
  botToBot: BotToBot;
  relay: boolean;
}

/** Each level before the owner changes anything: no bot and no model is open. */
export const LEVEL_DEFAULTS: Record<ContactLevel, Required<Omit<ContactChoices, "bots" | "models">>> = {
  acquaintance: { modelHours: "always", botToBot: "ask", relay: false },
  colleague: { modelHours: "always", botToBot: "ask_first", relay: false },
  friend: { modelHours: "always", botToBot: "allow", relay: true },
};

/** How many devices a person has, at most: listed at one time, and listed and
 * removed together. Past that a new one is refused with a sentence; removing
 * one always works (server/contacts/keys.ts). */
export const DEVICE_LIMITS = { listed: 200, total: 1000 } as const;

/** Where a new Sagax starts. The person changes the first one
 * (ContactStore.setDeviceLife). */
export interface ContactDeviceRules {
  /** How long a device is accepted without being renewed, so how long a contact
   * who missed a removal still accepts it (D-20261224-035). The person's own
   * choice, both ways: written on the lists they send, and applied to the lists
   * they receive. Between two people the shorter one counts. */
  deviceLifeMs: number;
  /** For a person who has several devices, a contact also wants a second one
   * to sign within that time. Off (D-20261224-039): a computer may renew itself
   * alone, and the contact's card says so (DevicesStanding.renewsAlone). */
  renewalNeedsSecondDevice: boolean;
  /** A contact added by link has the access of their level at once
   * (D-20261224-036), marked to verify (Contact.verifiedAt) until the two people
   * compared their codes. */
  linkAccessBeforeCode: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** What a person may choose for `deviceLifeMs`. The shortest is more than twice
 * RENEW_EVERY_MS: a list sent by a Sagax that runs is always young enough. The
 * longest is no choice made for the person: 100 years, so that a date stays a
 * date. */
export const DEVICE_LIFE_RANGE = { min: 7 * DAY_MS, max: 36500 * DAY_MS } as const;
/** A person's Sagax makes its list again when it is this old, whatever delay
 * they or their contacts chose. */
export const RENEW_EVERY_MS = 3 * DAY_MS;
/** How long a device that was put out may answer, and how long a new device or a
 * new sheet waits before it counts as an old one (docs/code/contact-devices.md).
 * Not the delay above: changing that one never cuts an answer short. */
export const ANSWER_WINDOW_MS = 30 * DAY_MS;

export const CONTACT_DEVICE_RULES: Readonly<ContactDeviceRules> = {
  deviceLifeMs: 30 * DAY_MS,
  renewalNeedsSecondDevice: false,
  linkAccessBeforeCode: true,
};

/** One device of a person: its id is its public key, in the form of a contact
 * id. Nothing else about it leaves that person's Sagax, its name included. */
export interface ListedDevice {
  id: string;
  /** The device is refused from then on, until its person renews it. */
  expiresAt: number;
}

/** The devices a person speaks from. Signed twice (server/contacts/device-list.ts). */
export interface DeviceList {
  /** the person's key id */
  person: string;
  /** Always higher in a newer list. */
  version: number;
  devices: ListedDevice[];
  /** Every device taken off since the first list, or since the last recovery
   * sheet. Said, not only left out: a removal that arrives late still counts. */
  removed: string[];
  /** Public half of the key printed on the person's recovery sheet. */
  recovery?: string;
  /** Version of the last list a recovery sheet made; the lists that follow
   * carry it. */
  recoveredAt?: number;
  /** The device, or the recovery key, that made this list. */
  signer: string;
}

export interface SignedDeviceList {
  list: DeviceList;
  personSignature: string;
  signerSignature: string;
  /** Another device of the person, over the same list. */
  second?: { device: string; signature: string };
}

/** A device put out: removed by name, or left off a list that removes another. */
export interface DeviceOut {
  /** The first time it was put out. It may answer for one window from then. */
  at: number;
  /** 1: by one device. 2: by two devices this contact knew at least as long. */
  rank: 1 | 2;
  /** Who did it: an answer names one of them. */
  by: string[];
}

/** A device a contact knows (docs/code/contact-devices.md, States). */
export interface KnownDevice {
  id: string;
  /** In what order this contact came to know its keys: lower is longer. */
  order: number;
  /** The reader's own clock then. */
  since: number;
  /** Put on the list by one device alone, less than a window ago. */
  fresh?: true;
  /** The last device that listed it and did not itself come in by it. When that
   * one is removed, this one goes too unless the list names it. Absent: on the
   * first list, or set by a settled sheet. */
  from?: string;
  out?: DeviceOut;
}

/** The public half of a recovery sheet a contact knows. */
export interface KnownSheet {
  id: string;
  order: number;
  since: number;
  /** New: the devices that named it. Absent once it is settled. */
  by?: string[];
  /** New, and named by two devices. */
  backed?: true;
  /** Version of the last list it made: an older one is a copy. */
  usedAt?: number;
  /** Two devices named another sheet in its place: it ends one window later,
   * unless one of them is put out meanwhile. */
  replaced?: { at: number; by: string[] };
  out?: DeviceOut;
}

/** What a contact keeps about a person's devices. */
export interface KnownDevices {
  /** The list in force. */
  signed: SignedDeviceList;
  /** The devices on it that count, and those put out less than a window ago. */
  devices: KnownDevice[];
  sheets: KnownSheet[];
  /** Every device removed by name, whichever list said so. */
  removed: string[];
  /** What a device that is no longer in `devices` came in by, the one forgotten
   * longest first: kept while a device still known came in through it, or was
   * put out by it, so that a line does not stop there. */
  lines?: { id: string; from: string }[];
  /** Last time two devices, or a sheet, stood behind the list. */
  confirmedAt: number;
  /** Equals removed each other: no device is accepted until something above
   * them says which stays. */
  disputed?: DeviceDispute;
}

export interface DeviceDispute {
  rank: 1 | 2;
  /** Everyone in it. */
  sides: string[];
  /** Those of `sides` that had put the others out. Two older devices end the
   * dispute with a list that removes all of these, or all of the others. */
  by: string[];
  /** Opened by the use of this new recovery sheet, named by a device that had
   * been put out. Absent: by a device's list. */
  sheet?: string;
}

/** A recovery sheet a contact would follow today. */
export interface SheetStanding {
  id: string;
  /** New: it speaks as the devices that named it. Absent: settled, it takes over
   * from every device, at any time, until the codes are compared again. */
  by?: string[];
  /** Two devices named another sheet in its place: when this one ends, unless
   * one of them (`endedBy`) is removed before. Known from the first day. */
  endsAt?: number;
  endedBy?: string[];
}

/** What a contact's card has to be able to say about their devices
 * (ContactStore.devicesStanding). */
export interface DevicesStanding {
  sheets: SheetStanding[];
  disputed?: DeviceDispute;
  /** One of their computers can renew itself alone, removed or not, for as long
   * as the removal has not arrived here (D-20261224-039: accepted, and said on
   * screen). */
  renewsAlone: boolean;
  /** The owner's own delay (ContactDeviceRules.deviceLifeMs). */
  deviceLifeMs: number;
}

/** Why a list was not taken. */
export const DEVICE_LIST_REFUSALS = [
  "invalid",
  "another_person",
  /** made by a device this side does not know: lists in between are missing */
  "unknown_signer",
  /** made by a device that was removed */
  "removed",
  /** a newer list is in force */
  "older",
  /** another list with the same version is in force */
  "conflict",
  /** dated after the reader's clock: one of the two clocks is wrong */
  "clock_ahead",
  /** leaves a device out without saying it is removed. The one refusal of a list
   * that may be in force: when a removed device brought in all it leaves out */
  "incomplete",
  /** devices removed each other, and nothing above them settled it */
  "disputed",
] as const;
export type DeviceListRefusal = (typeof DEVICE_LIST_REFUSALS)[number];

/** What a contact answers to the lists a person sent: the list they now have,
 * and why they did not take the last one. */
export interface DeviceListReceipt {
  version?: number;
  /** Digest of that list (listId in server/contacts/device-rules.ts). */
  id?: string;
  refused?: DeviceListRefusal;
  /** Keys on that list this contact does not accept: removed devices, or a
   * recovery sheet that was replaced. */
  without?: string[];
  /** With `removed` and `disputed`, the devices an answer has to name. With
   * `incomplete`, the ones the list leaves out: to add, or to remove by name
   * even though they were never on it. */
  sides?: string[];
  /** Every recovery sheet this contact would follow. The owner's side picks out
   * the ones it does not know (ContactKeyStore.listsFor). */
  sheets?: SheetStanding[];
  /** No device of this person is accepted, whatever became of the last list. */
  disputed?: DeviceDispute;
}

/** How the two people came to be contacts. */
export type ContactOrigin =
  /** face to face: a scanned code, or a code compared by hand */
  | { via: "in_person" }
  /** a single-use link */
  | { via: "link" }
  /** presented by a contact both have, named by that contact's key id */
  | { via: "introduction"; by: string };

/** What the other Sagax says about its person. Text to show, never proof of
 * who they are: a contact is its key id, whatever its name. */
export interface ContactCard {
  name: string;
  /** Version of their picture (opaque, like a principal's avatar). */
  photo?: string;
  /** They take the feminine form of a word about them ("Amie"). */
  feminine?: true;
}

/** What the other Sagax says it opens to the owner. Shown only: it opens
 * nothing on this side. */
export interface ContactOffers {
  bots: (SharedBot & { name: string })[];
  models: { id: string; name: string }[];
}

export interface Contact {
  /** Key id of the other person (isContactId). Never an address, a name or a
   * device. */
  id: string;
  card: ContactCard;
  level: ContactLevel;
  /** This contact's own choices, over its level's. */
  exceptions: ContactChoices;
  origin: ContactOrigin;
  addedAt: number;
  /** When both compared their codes. Absent: still to verify. */
  verifiedAt?: number;
  /** Last time the two apps reached each other. */
  lastSeenAt?: number;
  offers?: ContactOffers;
  /** Their devices, as this side last accepted them. */
  devices?: KnownDevices;
  /** Their last answer about the owner's own device list. */
  listReceipt?: DeviceListReceipt;
  /** The owner removed them: no access, the record stays. */
  removedAt?: number;
  /** The owner blocked them: no access, whatever else is set. */
  blockedAt?: number;
}

/** Someone blocked who was never a contact: their key is refused, and
 * unblocking them makes them a stranger again, not a contact. */
export interface BlockedStranger {
  id: string;
  name: string;
  blockedAt: number;
}

export function isActiveContact(contact: Contact): boolean {
  return contact.removedAt === undefined && contact.blockedAt === undefined;
}

/** Choices with a patch applied; an emptied map or value leaves no key. */
export function patchContactChoices(current: ContactChoices, patch: ContactChoicesPatch): ContactChoices {
  const next: ContactChoices = {};
  const bots = patchMap(current.bots, patch.bots);
  const models = patchMap(current.models, patch.models);
  if (bots) next.bots = bots;
  if (models) next.models = models;
  const modelHours = patch.modelHours === undefined ? current.modelHours : patch.modelHours;
  const botToBot = patch.botToBot === undefined ? current.botToBot : patch.botToBot;
  const relay = patch.relay === undefined ? current.relay : patch.relay;
  if (modelHours != null) next.modelHours = modelHours;
  if (botToBot != null) next.botToBot = botToBot;
  if (relay != null) next.relay = relay;
  return next;
}

function patchMap<V>(current: Record<string, V> | undefined, patch: Record<string, V | null> | undefined): Record<string, V> | undefined {
  const merged = Object.entries({ ...current, ...patch }).filter((entry): entry is [string, V] => entry[1] !== null);
  return merged.length ? Object.fromEntries(merged) : undefined;
}

/** Whether this contact may do anything at all: not removed, not blocked, and,
 * if the rules say so, codes compared for someone added by link. */
export function hasAccess(contact: Contact, rules: Pick<ContactDeviceRules, "linkAccessBeforeCode"> = CONTACT_DEVICE_RULES): boolean {
  return isActiveContact(contact) && (rules.linkAccessBeforeCode || contact.origin.via !== "link" || contact.verifiedAt !== undefined);
}

/** What this contact may do: the contact's exceptions, over the owner's
 * choices for the level, over the defaults. Null for someone removed or
 * blocked (and, if the rules say so, for someone added by link until the codes
 * are compared): they may do nothing, not even write.
 *
 * It says what the owner chose, not that a bot still exists, is still theirs,
 * or that its organization lets it out: whoever opens the door checks those. */
export function contactAccess(contact: Contact, levels: ContactLevelChoices, rules: Pick<ContactDeviceRules, "linkAccessBeforeCode"> = CONTACT_DEVICE_RULES): ContactAccess | null {
  if (!hasAccess(contact, rules)) return null;
  const level = levels[contact.level] ?? {};
  const own = contact.exceptions;
  const base = { ...LEVEL_DEFAULTS[contact.level], ...level, ...own };
  const bots = Object.entries({ ...level.bots, ...own.bots }).flatMap(([id, share]): SharedBot[] => (share === "closed" ? [] : [{ id, share }]));
  const models = Object.entries({ ...level.models, ...own.models }).filter(([, share]) => share === "open").map(([ref]) => ref);
  return {
    bots,
    models: base.modelHours === "never" ? [] : models,
    modelHours: base.modelHours,
    botToBot: base.botToBot,
    relay: base.relay,
  };
}
