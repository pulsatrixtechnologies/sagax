// The organization flag of #10252 (server/contacts/org-bot-contacts.ts,
// CONTACT_RULES in shared/contacts.ts): a new organization is closed, an admin
// opens it once for the whole org, personal bots are unaffected, and a member
// cannot change the flag.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isOwnerOnlyProtected } from "../owner-only-acl.ts";
import { ORG_BOT_CONTACTS_FILE, OrgBotContactsStore } from "./org-bot-contacts.ts";

let dir: string;
let store: OrgBotContactsStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sagax-org-bot-contacts-"));
  store = new OrgBotContactsStore(dir);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const fileOf = () => join(dir, ORG_BOT_CONTACTS_FILE);

describe("organization flag for sharing bots to contacts (#10252)", () => {
  it("a new organization is closed, so sharing its bot to a contact is refused", () => {
    expect(store.isOpen()).toBe(false);
    expect(store.mayShareBot({ onOrganizationServer: true })).toBe(false);
  });

  it("an admin opens it once, and a later change is still that one flag, not a per-member choice", () => {
    store.setOpen("admin", true);
    expect(store.isOpen()).toBe(true);
    expect(store.mayShareBot({ onOrganizationServer: true })).toBe(true);
    // Another admin changes the same single flag; nothing member-shaped exists.
    store.setOpen("admin", false);
    expect(store.mayShareBot({ onOrganizationServer: true })).toBe(false);
    const saved = JSON.parse(readFileSync(fileOf(), "utf8")) as Record<string, unknown>;
    expect(Object.keys(saved).sort()).toEqual(["openToOutsideContacts", "version"]);
    expect(isOwnerOnlyProtected(fileOf())).toBe(true);
  });

  it("a member's personal bot can be shared while the organization flag is still closed", () => {
    expect(store.mayShareBot({ onOrganizationServer: false })).toBe(true);
    store.setOpen("admin", true);
    expect(store.mayShareBot({ onOrganizationServer: false })).toBe(true);
  });

  it("a non-admin cannot change the flag", () => {
    expect(() => store.setOpen("member", true)).toThrow(/organization admin/);
    expect(store.isOpen()).toBe(false);
    // The refused change wrote no file at all.
    expect(() => readFileSync(fileOf())).toThrow();
  });
});