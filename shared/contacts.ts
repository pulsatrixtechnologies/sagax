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

/** The provisional rules of the lots of #10073, until the member and admin
 * screens arrive: pure checks a later path calls, never a record. */
export const CONTACT_RULES = {
  /** D-20261222-065 (#10252): a bot that lives on an organization server is
   * closed to contacts outside the organization, until an organization admin
   * opens the organization's flag once, for the whole org; a member can then
   * share it without asking again. Personal bots are not affected and need no
   * admin. True when the share may go on. */
  mayShareBot: (input: { onOrganizationServer: boolean; orgFlagOpen: boolean }): boolean =>
    !input.onOrganizationServer || input.orgFlagOpen,
};

/** Each level before the owner changes anything: no bot and no model is open. */
export const LEVEL_DEFAULTS: Record<ContactLevel, Required<Omit<ContactChoices, "bots" | "models">>> = {
  acquaintance: { modelHours: "always", botToBot: "ask", relay: false },
  colleague: { modelHours: "always", botToBot: "ask_first", relay: false },
  friend: { modelHours: "always", botToBot: "allow", relay: true },
};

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

/** What this contact may do: the contact's exceptions, over the owner's
 * choices for the level, over the defaults. Null for someone removed or
 * blocked: they may do nothing, not even write.
 *
 * It says what the owner chose, not that a bot still exists, is still theirs,
 * or that its organization lets it out: whoever opens the door checks those. */
export function contactAccess(contact: Contact, levels: ContactLevelChoices): ContactAccess | null {
  if (!isActiveContact(contact)) return null;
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
