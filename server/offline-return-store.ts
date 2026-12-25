// Where returned offline proposals wait (#6581 lot 4, #8605):
// `org-offline-returns.json` in the data folder, { version: 1, proposals },
// written atomically with mode 0600 (shared/offline-return.ts). A proposal
// is answered once: accepting adds its marked segment and writes its notes;
// declining drops it. The bot's settings are never part of a proposal.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { writeFileAtomic } from "./atomic.ts";
import { parseOfflineReturns, type OfflineReturnProposal, type OfflineReturnStatus } from "../shared/offline-return.ts";

export const OFFLINE_RETURNS_FILE = "org-offline-returns.json";

export class OfflineReturnStore {
  private readonly path: string;
  private proposals: OfflineReturnProposal[] = [];

  constructor(path: string) {
    this.path = path;
    if (!existsSync(path)) return;
    try {
      this.proposals = parseOfflineReturns(JSON.parse(readFileSync(path, "utf8")));
    } catch (error) {
      console.error(`offline-returns: ${path} is unreadable (${error instanceof Error ? error.message : String(error)}); starting with no proposals`);
    }
  }

  list(botId?: string): OfflineReturnProposal[] {
    return this.proposals
      .filter((proposal) => !botId || proposal.botId === botId)
      .map((proposal) => ({ ...proposal, conversation: [...proposal.conversation], notes: [...proposal.notes] }));
  }

  get(id: string): OfflineReturnProposal | null {
    return this.proposals.find((proposal) => proposal.id === id) ?? null;
  }

  add(proposal: OfflineReturnProposal): OfflineReturnProposal {
    this.proposals = [...this.proposals, proposal];
    this.persist();
    return proposal;
  }

  /** Closes a pending proposal with the person's answer; null when there is
   * no such proposal or it was already answered. */
  answer(id: string, status: Exclude<OfflineReturnStatus, "pending">): OfflineReturnProposal | null {
    const current = this.proposals.find((proposal) => proposal.id === id);
    if (!current || current.status !== "pending") return null;
    current.status = status;
    current.answeredAt = Date.now();
    this.persist();
    return { ...current, conversation: [...current.conversation], notes: [...current.notes] };
  }

  /** Account deletion: this person's proposals, conversation text included. */
  forgetPerson(principalId: string): void {
    const who = principalId.trim().toLowerCase();
    const kept = this.proposals.filter((proposal) => proposal.ownerUserId.trim().toLowerCase() !== who);
    if (kept.length === this.proposals.length) return;
    this.proposals = kept;
    this.persist();
  }

  private persist(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileAtomic(this.path, `${JSON.stringify({ version: 1, proposals: this.proposals }, null, 2)}\n`, { mode: 0o600 });
  }
}

const stores = new Map<string, OfflineReturnStore>();

/** The one store of a data folder. */
export function offlineReturnStore(dataDir: string): OfflineReturnStore {
  const path = join(dataDir, OFFLINE_RETURNS_FILE);
  let store = stores.get(path);
  if (!store) {
    store = new OfflineReturnStore(path);
    stores.set(path, store);
  }
  return store;
}