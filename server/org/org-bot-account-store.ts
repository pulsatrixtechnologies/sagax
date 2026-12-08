// Where the organization's accounts for bots are kept (D-20261207-039):
// `org-bot-accounts.json` in the data folder, { version: 1, accounts },
// written atomically with mode 0600. Ids and labels only: whose sign-in, which
// of their account folders, which bots. Never a token (server/org/org-bot-accounts.ts).
// One store per data folder for the process, so the turn's credential input,
// the console routes and the bot owner's route read the same record.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import { grantsOfBot, parseOrgBotAccounts, type OrgBotAccount, type OrgBotAccountGrant } from "./org-bot-accounts.ts";

export const ORG_BOT_ACCOUNTS_FILE = "org-bot-accounts.json";

export class OrgBotAccountStore {
  private readonly path: string;
  private accounts: OrgBotAccount[] = [];

  constructor(path: string) {
    this.path = path;
    if (!existsSync(path)) return;
    try {
      this.accounts = parseOrgBotAccounts(JSON.parse(readFileSync(path, "utf8")));
    } catch (error) {
      console.error(`org-bot-accounts: ${path} is unreadable (${error instanceof Error ? error.message : String(error)}); starting with no account for bots`);
    }
  }

  list(): OrgBotAccount[] {
    return this.accounts.map((account) => ({ ...account, botIds: [...account.botIds] }));
  }

  /** The accounts one bot is named on: read for every turn's credentials,
   * so nothing is copied when no account exists. */
  grantsFor(botId: string): OrgBotAccountGrant[] {
    return this.accounts.length ? grantsOfBot(this.accounts, botId) : [];
  }

  /** Replaces the record and writes it; false when nothing changed. */
  save(next: readonly OrgBotAccount[]): boolean {
    const cleaned = parseOrgBotAccounts({ accounts: next });
    if (JSON.stringify(cleaned) === JSON.stringify(this.accounts)) return false;
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileAtomic(this.path, `${JSON.stringify({ version: 1, accounts: cleaned }, null, 2)}\n`, { mode: 0o600 });
    this.accounts = cleaned;
    return true;
  }
}

const stores = new Map<string, OrgBotAccountStore>();

/** The one store of a data folder. */
export function orgBotAccountStore(dataDir: string): OrgBotAccountStore {
  const path = join(dataDir, ORG_BOT_ACCOUNTS_FILE);
  let store = stores.get(path);
  if (!store) {
    store = new OrgBotAccountStore(path);
    stores.set(path, store);
  }
  return store;
}
