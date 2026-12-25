// The contacts of one person (server/contacts/store.ts, shared/contacts.ts):
// who sees them, what a level and an exception open, and what no record keeps.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { contactAccess, LEVEL_DEFAULTS, type ContactLevel } from "../../shared/contacts.ts";
import { ContactError, ContactStore, CONTACTS_FILE, type NewContact } from "./store.ts";

const ROBIN = "pr_00000000-0000-4000-8000-000000000001";
const ZARA = "pr_00000000-0000-4000-8000-000000000002";
/** A key id that starts with these words: 32 bytes, 43 characters. */
const key = (words: string) => `${words.padEnd(42, "_")}A`;
const ADA = key("-ada");
const NIMBUS = key("nimbus");
const COSMO = key("cosmo");
const ATLAS = "11111111-1111-4111-8111-111111111111";
const IRIS = "22222222-2222-4222-8222-222222222222";
const MODEL = "desk11434::qwen3:8b";

let dir: string;
let clock: number;
let store: ContactStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sagax-contacts-"));
  clock = 1_000;
  store = new ContactStore(dir, () => clock);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const fileOf = (owner: string) => join(dir, "principals", owner, CONTACTS_FILE);
const person = (id: string, name: string, level: ContactLevel, origin: NewContact["origin"] = { via: "in_person" }): NewContact => ({ id, card: { name }, level, origin });
const codeOf = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    if (error instanceof ContactError) return error.code;
    throw error;
  }
  return "no error";
};
/** Every read and every change of one contact, for the refusals. */
const every = (owner: string, id: string): Array<() => unknown> => [
  () => store.markVerified(owner, id),
  () => store.setLevel(owner, id, "friend"),
  () => store.setExceptions(owner, id, { bots: { [ATLAS]: "talk" } }),
  () => store.noteAnnouncement(owner, id, { card: { name: "Someone" } }),
  () => store.remove(owner, id),
  () => store.restore(owner, id),
  () => store.unblock(owner, id),
];

describe("a level is a starting point", () => {
  it("gives a new friend what is open to friends, and an acquaintance nothing", () => {
    store.setLevelChoices(ROBIN, "friend", { bots: { [ATLAS]: "talk", [IRIS]: "copy" }, models: { [MODEL]: "open" } });
    store.add(ROBIN, person(ADA, "Ada", "friend"));
    store.add(ROBIN, person(NIMBUS, "Nimbus", "acquaintance"));
    expect(store.access(ROBIN, ADA)).toEqual({ bots: [{ id: ATLAS, share: "talk" }, { id: IRIS, share: "copy" }], models: [MODEL], modelHours: "always", botToBot: "allow", relay: true });
    expect(store.access(ROBIN, NIMBUS)).toEqual({ bots: [], models: [], modelHours: "always", botToBot: "ask", relay: false });
  });

  it("reaches the contacts already there, and closes for them too", () => {
    store.add(ROBIN, person(ADA, "Ada", "colleague"));
    store.setLevelChoices(ROBIN, "colleague", { bots: { [ATLAS]: "talk" } });
    expect(store.access(ROBIN, ADA)?.bots).toEqual([{ id: ATLAS, share: "talk" }]);
    store.setLevelChoices(ROBIN, "colleague", { bots: { [ATLAS]: null } });
    expect(store.access(ROBIN, ADA)?.bots).toEqual([]);
  });

  it("starts from the defaults of each level, all of them adjustable", () => {
    for (const level of ["acquaintance", "colleague", "friend"] as const) {
      const id = key(level);
      store.add(ROBIN, person(id, level, level));
      expect(store.access(ROBIN, id)).toEqual({ bots: [], models: [], ...LEVEL_DEFAULTS[level] });
      store.setLevelChoices(ROBIN, level, { botToBot: "ask_first", relay: true, modelHours: "evening" });
      expect(store.access(ROBIN, id)).toMatchObject({ botToBot: "ask_first", relay: true, modelHours: "evening" });
    }
  });
});

describe("an exception belongs to one contact", () => {
  beforeEach(() => {
    store.setLevelChoices(ROBIN, "friend", { bots: { [ATLAS]: "talk" }, models: { [MODEL]: "open" } });
    store.add(ROBIN, person(ADA, "Ada", "friend"));
    store.add(ROBIN, person(NIMBUS, "Nimbus", "friend"));
  });

  it("survives a change of level and changes nobody else", () => {
    const before = store.access(ROBIN, NIMBUS);
    store.setExceptions(ROBIN, ADA, { bots: { [ATLAS]: "closed", [IRIS]: "talk" }, botToBot: "ask", relay: false });
    store.setLevel(ROBIN, ADA, "colleague");
    expect(store.get(ROBIN, ADA)).toMatchObject({ level: "colleague", exceptions: { bots: { [ATLAS]: "closed", [IRIS]: "talk" }, botToBot: "ask", relay: false } });
    // the new starting point under them: a colleague has no model open
    expect(store.access(ROBIN, ADA)).toEqual({ bots: [{ id: IRIS, share: "talk" }], models: [], modelHours: "always", botToBot: "ask", relay: false });
    store.setLevel(ROBIN, ADA, "friend");
    expect(store.access(ROBIN, ADA)).toMatchObject({ bots: [{ id: IRIS, share: "talk" }], models: [MODEL], botToBot: "ask" });
    expect(store.access(ROBIN, NIMBUS)).toEqual(before);
  });

  it("wins over a later change of the level, until it is given back", () => {
    store.setExceptions(ROBIN, ADA, { bots: { [IRIS]: "closed" }, models: { [MODEL]: "closed" } });
    store.setLevelChoices(ROBIN, "friend", { bots: { [IRIS]: "copy" } });
    expect(store.access(ROBIN, ADA)).toMatchObject({ bots: [{ id: ATLAS, share: "talk" }], models: [] });
    store.setExceptions(ROBIN, ADA, { bots: { [IRIS]: null }, models: { [MODEL]: null } });
    expect(store.get(ROBIN, ADA)?.exceptions).toEqual({});
    expect(store.access(ROBIN, ADA)).toEqual(store.access(ROBIN, NIMBUS));
  });

  it("shuts every model with the hours, and keeps the list", () => {
    store.setExceptions(ROBIN, ADA, { modelHours: "never" });
    expect(store.access(ROBIN, ADA)?.models).toEqual([]);
    store.setExceptions(ROBIN, ADA, { modelHours: "idle" });
    expect(store.access(ROBIN, ADA)).toMatchObject({ models: [MODEL], modelHours: "idle" });
  });
});

describe("contacts belong to one owner", () => {
  it("answers another owner as for a contact that does not exist", () => {
    store.add(ROBIN, person(ADA, "Ada", "friend"));
    store.block(ROBIN, { id: COSMO, name: "Cosmo" });
    const before = readFileSync(fileOf(ROBIN), "utf8");
    expect(store.list(ZARA)).toEqual([]);
    expect(store.blockedStrangers(ZARA)).toEqual([]);
    expect(store.get(ZARA, ADA)).toBeUndefined();
    expect(store.access(ZARA, ADA)).toBeNull();
    for (const [index, run] of every(ZARA, ADA).entries()) expect(codeOf(run)).toBe(codeOf(every(ZARA, key("unknown"))[index]!));
    for (const run of every(ZARA, ADA)) expect(codeOf(run)).toBe("not_found");
    expect(readFileSync(fileOf(ROBIN), "utf8")).toBe(before);
    expect(existsSync(fileOf(ZARA))).toBe(false);
  });

  it("keeps the same person apart for two owners", () => {
    store.add(ROBIN, person(ADA, "Ada", "friend"));
    store.add(ZARA, person(ADA, "Ada", "acquaintance"));
    store.setLevelChoices(ROBIN, "friend", { bots: { [ATLAS]: "talk" } });
    store.block(ROBIN, { id: ADA, name: "Ada" });
    expect(store.access(ROBIN, ADA)).toBeNull();
    expect(store.access(ZARA, ADA)).toMatchObject({ bots: [], relay: false });
    store.eraseOwner(ROBIN);
    expect(store.list(ROBIN)).toEqual([]);
    expect(store.list(ZARA)).toHaveLength(1);
  });

  it("refuses an owner that is not a person's exact id, before any path", () => {
    for (const owner of ["", ".", "..", "../principals", `${ROBIN}/..`, ROBIN.toUpperCase(), ` ${ROBIN}`, "local-owner"]) {
      expect(codeOf(() => store.list(owner))).toBe("invalid_owner");
      expect(codeOf(() => store.add(owner, person(ADA, "Ada", "friend")))).toBe("invalid_owner");
      expect(codeOf(() => store.eraseOwner(owner))).toBe("invalid_owner");
    }
    expect(readdirSync(dir)).toEqual([]);
  });

  it.skipIf(process.platform === "win32")("writes a file only its account reads", () => {
    store.add(ROBIN, person(ADA, "Ada", "friend"));
    expect(statSync(fileOf(ROBIN)).mode & 0o777).toBe(0o600);
  });
});

describe("a file that cannot be read whole is left as it is", () => {
  const plant = (text: string) => {
    mkdirSync(dirname(fileOf(ROBIN)), { recursive: true });
    writeFileSync(fileOf(ROBIN), text);
  };
  const saved = () => {
    store.add(ROBIN, person(ADA, "Ada", "friend"));
    return JSON.parse(readFileSync(fileOf(ROBIN), "utf8")) as { version: number; contacts: Record<string, unknown>[]; blockedStrangers: unknown[] };
  };

  it.each([
    ["cut short", () => "{\"version\":1,\"contacts\":["],
    ["empty", () => ""],
    ["from a newer version", () => JSON.stringify({ ...saved(), version: 4 })],
    ["with one contact it does not understand", () => { const data = saved(); return JSON.stringify({ ...data, contacts: [...data.contacts, { ...data.contacts[0], id: NIMBUS, level: "family" }] }); }],
    ["with one key twice", () => { const data = saved(); return JSON.stringify({ ...data, blockedStrangers: [{ id: ADA, name: "Ada", blockedAt: 1 }] }); }],
  ])("%s", (_name, text) => {
    const bytes = text();
    plant(bytes);
    const reads = [() => store.list(ROBIN), () => store.get(ROBIN, ADA), () => store.levels(ROBIN), () => store.blockedStrangers(ROBIN), () => store.access(ROBIN, ADA)];
    const writes = [...every(ROBIN, ADA), () => store.add(ROBIN, person(NIMBUS, "Nimbus", "friend")), () => store.block(ROBIN, { id: COSMO, name: "Cosmo" }), () => store.setLevelChoices(ROBIN, "friend", { relay: false })];
    for (const run of [...reads, ...writes]) expect(codeOf(run)).toBe("store_unavailable");
    expect(readFileSync(fileOf(ROBIN), "utf8")).toBe(bytes);
    // deleting the account still removes it
    store.eraseOwner(ROBIN);
    expect(existsSync(fileOf(ROBIN))).toBe(false);
  });

  it.skipIf(process.platform === "win32")("a link in its place is not followed", () => {
    store.add(ZARA, person(ADA, "Ada", "friend"));
    mkdirSync(dirname(fileOf(ROBIN)), { recursive: true });
    symlinkSync(fileOf(ZARA), fileOf(ROBIN));
    expect(codeOf(() => store.list(ROBIN))).toBe("store_unavailable");
    expect(codeOf(() => store.remove(ROBIN, ADA))).toBe("store_unavailable");
    expect(store.access(ZARA, ADA)).not.toBeNull();
  });
});

describe("removing and blocking", () => {
  beforeEach(() => {
    store.setLevelChoices(ROBIN, "friend", { bots: { [ATLAS]: "talk" } });
    store.add(ROBIN, person(ADA, "Ada", "friend"));
    store.setExceptions(ROBIN, ADA, { bots: { [IRIS]: "talk" } });
  });

  it("a removed contact has no access and is not added again until restored", () => {
    const before = store.access(ROBIN, ADA);
    store.remove(ROBIN, ADA);
    expect(store.access(ROBIN, ADA)).toBeNull();
    expect(codeOf(() => store.add(ROBIN, person(ADA, "Ada", "friend")))).toBe("removed");
    // what they already had open, or a level opened since, gives nothing back
    store.setExceptions(ROBIN, ADA, { bots: { [ATLAS]: "talk" } });
    store.setLevel(ROBIN, ADA, "colleague");
    store.setLevel(ROBIN, ADA, "friend");
    store.setExceptions(ROBIN, ADA, { bots: { [ATLAS]: null } });
    expect(store.access(ROBIN, ADA)).toBeNull();
    store.restore(ROBIN, ADA);
    expect(store.access(ROBIN, ADA)).toEqual(before);
  });

  it("a blocked contact has no access and is not added again until unblocked", () => {
    const before = store.access(ROBIN, ADA);
    store.block(ROBIN, { id: ADA, name: "Another name" });
    expect(store.get(ROBIN, ADA)?.card.name).toBe("Ada");
    expect(store.access(ROBIN, ADA)).toBeNull();
    expect(codeOf(() => store.add(ROBIN, person(ADA, "Ada", "friend")))).toBe("blocked");
    store.restore(ROBIN, ADA);
    expect(store.access(ROBIN, ADA)).toBeNull();
    store.unblock(ROBIN, ADA);
    expect(store.access(ROBIN, ADA)).toEqual(before);
  });

  it("unblocking someone removed leaves them removed", () => {
    store.remove(ROBIN, ADA);
    store.block(ROBIN, { id: ADA, name: "Ada" });
    store.unblock(ROBIN, ADA);
    expect(store.access(ROBIN, ADA)).toBeNull();
    expect(codeOf(() => store.add(ROBIN, person(ADA, "Ada", "friend")))).toBe("removed");
  });

  it("a blocked stranger never becomes a contact by being unblocked", () => {
    store.block(ROBIN, { id: COSMO, name: "Cosmo" });
    store.block(ROBIN, { id: COSMO, name: "Cosmo" });
    expect(store.blockedStrangers(ROBIN)).toEqual([{ id: COSMO, name: "Cosmo", blockedAt: 1_000 }]);
    expect(codeOf(() => store.add(ROBIN, person(COSMO, "Cosmo", "friend")))).toBe("blocked");
    store.unblock(ROBIN, COSMO);
    expect(store.get(ROBIN, COSMO)).toBeUndefined();
    expect(store.access(ROBIN, COSMO)).toBeNull();
    expect(store.add(ROBIN, person(COSMO, "Cosmo", "acquaintance")).id).toBe(COSMO);
  });

  it("a blocked key does not come back under another spelling of the same bytes", () => {
    store.block(ROBIN, { id: COSMO, name: "Cosmo" });
    const other = `${COSMO.slice(0, 42)}B`;
    expect(Buffer.from(other, "base64url")).toEqual(Buffer.from(COSMO, "base64url"));
    expect(codeOf(() => store.add(ROBIN, person(other, "Cosmo", "friend")))).toBe("invalid_contact");
  });

  it("refuses the same person twice", () => {
    expect(codeOf(() => store.add(ROBIN, person(ADA, "Ada", "acquaintance")))).toBe("already_contact");
    expect(store.get(ROBIN, ADA)?.level).toBe("friend");
  });
});

describe("what a record says", () => {
  it("is verified in person, and waits for the comparison otherwise", () => {
    expect(store.add(ROBIN, person(ADA, "Ada", "friend")).verifiedAt).toBe(1_000);
    expect(store.add(ROBIN, person(NIMBUS, "Nimbus", "friend", { via: "link" })).verifiedAt).toBeUndefined();
    expect(store.add(ROBIN, person(COSMO, "Cosmo", "friend", { via: "introduction", by: ADA }))).toMatchObject({ origin: { via: "introduction", by: ADA } });
    expect(store.get(ROBIN, COSMO)?.verifiedAt).toBeUndefined();
    clock = 2_000;
    expect(store.markVerified(ROBIN, NIMBUS).verifiedAt).toBe(2_000);
    clock = 3_000;
    expect(store.markVerified(ROBIN, NIMBUS).verifiedAt).toBe(2_000);
  });

  it("two people with one name are two contacts", () => {
    store.add(ROBIN, person(ADA, "Ada", "friend"));
    store.add(ROBIN, person(NIMBUS, "Ada", "acquaintance"));
    expect(store.list(ROBIN).map((entry) => [entry.id, entry.level])).toEqual([[ADA, "friend"], [NIMBUS, "acquaintance"]]);
  });

  it("takes what the other side announces as text to show, never as a right", () => {
    store.add(ROBIN, person(ADA, "Ada", "acquaintance", { via: "link" }));
    const before = store.access(ROBIN, ADA);
    clock = 5_000;
    const said = {
      card: { name: "Ada‮\n Q", photo: "v2", feminine: true as const },
      offers: { bots: [{ id: ATLAS, name: "Plume", share: "talk" as const }], models: [{ id: MODEL, name: "Qwen 3" }] },
      level: "friend", exceptions: { relay: true }, verifiedAt: 1, blockedAt: 1,
    };
    store.noteAnnouncement(ROBIN, ADA, said);
    expect(store.get(ROBIN, ADA)).toEqual({
      id: ADA, level: "acquaintance", exceptions: {}, origin: { via: "link" }, addedAt: 1_000, lastSeenAt: 5_000,
      card: { name: "Ada Q", photo: "v2", feminine: true }, offers: said.offers,
    });
    expect(store.access(ROBIN, ADA)).toEqual(before);
    store.remove(ROBIN, ADA);
    clock = 6_000;
    expect(store.noteAnnouncement(ROBIN, ADA, { card: { name: "Eve" } })).toMatchObject({ card: { name: "Ada Q" }, lastSeenAt: 5_000 });
  });

  it("cannot keep a switch that hides the conversation from the owner, nor an answering model", () => {
    const extra = { hideFromOwner: true, ownerCanRead: false, privateConversation: true, model: "any-model", modelId: "any-model", answerModel: "any-model" };
    store.add(ROBIN, { ...person(ADA, "Ada", "friend"), ...extra, exceptions: extra } as NewContact);
    store.setExceptions(ROBIN, ADA, { ...extra, relay: false });
    store.setLevelChoices(ROBIN, "friend", { ...extra, bots: { [ATLAS]: "talk" } });
    const clean = readFileSync(fileOf(ROBIN), "utf8");
    // and a file edited by hand loses them at the first read, for good at the next save
    const data = JSON.parse(clean) as { contacts: Record<string, unknown>[] };
    const first = data.contacts[0]!;
    Object.assign(first, extra, { card: { ...(first.card as object), ...extra }, exceptions: { ...(first.exceptions as object), ...extra } });
    writeFileSync(fileOf(ROBIN), JSON.stringify({ ...data, ...extra }));
    expect(store.list(ROBIN)).toEqual((JSON.parse(clean) as { contacts: unknown[] }).contacts);
    store.setLevel(ROBIN, ADA, "friend");
    for (const text of [clean, readFileSync(fileOf(ROBIN), "utf8")]) expect(text).not.toMatch(/hideFromOwner|ownerCanRead|privateConversation|any-model/);
    // a bot's share has room for how, and for nothing else
    expect(codeOf(() => store.setExceptions(ROBIN, ADA, { bots: { [ATLAS]: { share: "talk", model: "any-model" } } } as never))).toBe("invalid_contact");
  });

  it("refuses what is not a contact", () => {
    for (const bad of [person("short", "Ada", "friend"), person("192.168.1.20:8080".padEnd(43, "A"), "Ada", "friend"), person(`${ADA}A`, "Ada", "friend"), person(ADA, " ‮\n", "friend"), person(ADA, "A".repeat(201), "friend"), person(ADA, "Ada", "family" as ContactLevel)]) {
      expect(codeOf(() => store.add(ROBIN, bad))).toBe("invalid_contact");
    }
    expect(existsSync(fileOf(ROBIN))).toBe(false);
    store.add(ROBIN, person(ADA, "Ada", "friend"));
    const proto = JSON.parse("{\"bots\":{\"__proto__\":\"talk\"}}") as { bots: Record<string, "talk"> };
    try { store.setExceptions(ROBIN, ADA, proto); } catch (error) { expect(error).toBeInstanceOf(ContactError); }
    expect(store.access(ROBIN, ADA)?.bots).toEqual([]);
  });
});

it("is not wired: no server file creates the store yet", () => {
  // the lot that opens a door to it (keys, then transport) removes this case
  // and calls eraseOwner from the account deletion in the same change
  const index = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
  expect(index).not.toMatch(/contacts\/store/);
});

describe("access before the codes are compared", () => {
  it("is open by default for a contact added by link, and one setting closes it", () => {
    const added = store.add(ROBIN, person(ADA, "Ada", "friend", { via: "link" }));
    expect(store.access(ROBIN, ADA)).not.toBeNull();
    expect(contactAccess(added, {}, { linkAccessBeforeCode: false })).toBeNull();
    const compared = store.markVerified(ROBIN, ADA);
    expect(contactAccess(compared, {}, { linkAccessBeforeCode: false })).toEqual(store.access(ROBIN, ADA));
    const met = store.add(ROBIN, person(NIMBUS, "Nimbus", "friend"));
    expect(contactAccess(met, {}, { linkAccessBeforeCode: false })).not.toBeNull();
  });

  it("reads a file of an earlier version and saves it as the current one, which the earlier ones refuse", () => {
    store.add(ROBIN, person(ADA, "Ada", "friend"));
    const text = readFileSync(fileOf(ROBIN), "utf8");
    expect(JSON.parse(text)).toMatchObject({ version: 3 });
    for (const [earlier, level] of [[1, "colleague"], [2, "acquaintance"]] as const) {
      writeFileSync(fileOf(ROBIN), text.replace("\"version\": 3", `"version": ${earlier}`));
      store.setLevel(ROBIN, ADA, level);
      expect(JSON.parse(readFileSync(fileOf(ROBIN), "utf8"))).toMatchObject({ version: 3, contacts: [{ id: ADA, level }] });
    }
  });
});
