// The organization flag of #10252 (D-20261222-065): whether bots of this
// organization server may be shared to contacts outside the organization.
// Closed by default; an organization admin opens it once, for the whole org,
// and a member then shares without asking again. One flag only,
// `org-bot-contacts.json` in the data folder, mode 0600: there is no
// per-member choice. The check a later share path calls is
// CONTACT_RULES.mayShareBot (shared/contacts.ts). No route, no screen here.
import { lstatSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

import { CONTACT_RULES } from "../../shared/contacts.ts";
import type { OrgRole } from "../../shared/org-role.ts";
import { writeFileAtomic } from "../atomic.ts";

export const ORG_BOT_CONTACTS_FILE = "org-bot-contacts.json";

const file = z.object({
  version: z.literal(1),
  openToOutsideContacts: z.boolean().optional(),
});

export class OrgBotContactsStore {
  private readonly path: string;

  constructor(dataDir: string) {
    this.path = join(dataDir, ORG_BOT_CONTACTS_FILE);
  }

  /** Whether the organization opened its bots to contacts outside it. An
   * absent file and an unreadable one both mean closed: the lock fails
   * closed, and a damaged file is never read as open and never rewritten. */
  isOpen(): boolean {
    try {
      if (!lstatSync(this.path).isFile()) return false;
      return file.parse(JSON.parse(readFileSync(this.path, "utf8"))).openToOutsideContacts === true;
    } catch {
      return false;
    }
  }

  /** An organization admin opens (or closes) the flag once, for the whole
   * organization. A member's role changes nothing: there is no per-member
   * choice, only this one flag. */
  setOpen(role: OrgRole, open: boolean): void {
    if (role !== "owner" && role !== "admin") throw new Error("Only an organization admin can change this setting.");
    const path = this.path;
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileAtomic(path, `${JSON.stringify({ version: 1, openToOutsideContacts: open }, null, 2)}\n`, { mode: 0o600 });
  }

  /** The check a later share path calls: may this bot be shared to a contact
   * outside the organization? */
  mayShareBot(input: { onOrganizationServer: boolean }): boolean {
    return CONTACT_RULES.mayShareBot({ onOrganizationServer: input.onOrganizationServer, orgFlagOpen: this.isOpen() });
  }
}