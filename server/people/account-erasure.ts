// The inventory of what this server keeps of one person, outside the bots and
// conversations their account deletion removes first
// (server/index-leaves/erasePersonDataNow.ts). Account deletion walks
// PERSON_PLACES: a place that is not here is not erased. KEPT_PLACES says what
// stays on purpose, and why.
//
// Adding something the server writes per person:
//   - under `principals/<person id>/`: nothing to add, the whole folder goes;
//   - anywhere else: a place here, a seed in server/testing/person-data-seed.ts
//     and, for a new module, its line in
//     server/people/account-erasure.guard.test.ts. The guards fail otherwise.
//
// A store that keeps its file in memory is asked through its own
// `forgetPerson`: removing lines from the file behind it would bring them back
// at its next write.
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, sep } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import { forgetInsightsDisplay } from "../insights/activation-notice.ts";
import { AttachmentUploaders } from "../attachments/attachment-uploaders.ts";
import { browserProfileDirectory, browserSessionId } from "../browser/browser-engine.ts";
import { removePersonProjectFolders } from "../computer/project-folder.ts";
import { compactMemoryDir } from "../context/compact-prompt.ts";
import { PERSONAL_COPY_DIR } from "../personal-copy.ts";
import { cancelScheduledRoomMessagesOf } from "../scheduled-sends/scheduled-room-message-service.ts";
import { forgetThreadReadsOf } from "../messages/message-db.ts";
import { personParticipant } from "../messages/read-receipts.ts";
import { erasePersonThreadFiles } from "../threads/person-thread-erase.ts";
import { personMemoryKey } from "../memory/team-memory-scope.ts";
import { personPayer } from "../models/model-access-refusals.ts";
import { forgetPersonMovedArtifacts } from "../pages/page-source-migration.ts";
import { personalProfilePartition } from "./person-settings.ts";
import { principalDir } from "./principal-dir.ts";

/** The person whose account is being deleted, with what had to be read before
 * their bots and conversations went. */
export interface ErasedPerson {
  /** Their principal id, lower case. */
  id: string;
  /** The bots they owned (deleted). */
  ownedBotIds: ReadonlySet<string>;
  /** Every bot that existed when the deletion started, theirs included. */
  botIds: readonly string[];
  /** Every conversation deleted with the account. */
  threadIds: ReadonlySet<string>;
  /** The browser profiles their settings named. */
  browserProfileIds: readonly string[];
  /** The tool servers a turn of theirs could have read. */
  toolServers: readonly string[];
}

interface Forgets { forgetPerson(person: string): unknown }
interface ForgetsBot { forgetBot(botId: string): unknown }

/** What the server hands the inventory: its own store instances. */
export interface PersonStores {
  dataDir: string;
  /** Close and clear a personal browser profile's running session. */
  closeBrowserSession(session: string): Promise<unknown> | unknown;
  /** Leave their tailnet, while its credentials still exist. */
  leaveTailnet(person: string): Promise<unknown> | unknown;
  signalLedger: Forgets;
  signalGate: Forgets;
  proactiveChoices: Forgets;
  watchMemory: { forget(person: string): void; save(): void };
  proactiveProposals: Forgets & ForgetsBot;
  proactivePending: ForgetsBot;
  backgroundBriefs: ForgetsBot;
  botPreferences: ForgetsBot;
  xAccounts: ForgetsBot;
  ptt: { remove(person: string): void };
  reachMe: { removePerson(person: string): void };
  reachCodes: { removePerson(person: string): void };
  reachSecrets: { forgetPerson(person: string, botIds: Iterable<string>): void };
  phoneContacts: Forgets;
  phoneTools: Forgets;
  outboundCalls: Forgets;
  orderFollowUps: Forgets;
  offlineReturns: Forgets;
  productFix: Forgets;
  roleJournal: Forgets & ForgetsBot;
  hostComputers: Forgets;
  remoteHostAccess: Forgets;
  remoteHostTeams: Forgets;
  remoteHostSharing: Forgets;
  remoteSessions: Forgets;
  pages: Forgets;
  pageStore: Forgets;
  pageDataApprovals: Forgets;
  pageLinkApprovals: Forgets;
  artifacts: Forgets;
  ownerApprovals: Forgets;
  customRules: Forgets;
  confinedWrites: { forget(botIds: ReadonlySet<string>, threadIds: ReadonlySet<string>): void };
  botEvents: Forgets;
  botWizard: Forgets & { remove(botId: string): void };
  appAttest: { removePerson(person: string): void };
  securityKeys: Forgets;
  claudeArtifacts: Forgets;
  cloudAgents: Forgets;
  branchArchive: Forgets;
  computerCare: { remove(key: string): void };
  connectors: { forget(principalId: string): void };
  updateHistory: Forgets;
  botTasks: Forgets;
  desktopBridges: Forgets;
  desktopModels: Forgets;
  sectionContexts: Forgets;
  templateLinks: { list(createdBy?: string): ReadonlyArray<{ id: string }>; revoke(id: string): boolean };
  workflows: Forgets;
  toolRefusals: Forgets;
  toolKeep: { forgetPerson(person: string, servers: Iterable<string>): void };
  threadStarters: Forgets;
  planHistory: { forget(scope: string): void };
  limitResets: { forgetScope(scope: string): void };
  limitFailover: Forgets;
  videoJobs: { forgetPerson(person: string, threadIds: ReadonlySet<string>): void };
  accountNames: Forgets;
  teamMemory: { clearSection(section: string): void };
  consoleMirror: Forgets;
  feedback: Forgets;
  grokBridge: Forgets;
  grokBridgeSecrets: { set(person: string, key: string | undefined): void };
  githubCredentials: Forgets;
  listening: { forgetPerson(person: string, threadIds: ReadonlySet<string>): void };
  lostEngineAccess: Forgets;
  engineRefusals: Forgets;
  routines: { removeForBots(botIds: ReadonlySet<string>): void };
  routineShares: Forgets;
  webhooks: { removeForBots(botIds: ReadonlySet<string>): void };
  marketplaces: Forgets;
  /** Whether something that stays uses this stored file: a conversation, a
   * picture (bot, room, card, new-bot template), a routine or a calendar call. */
  attachmentReferenced(name: string): boolean;
  signIns: Forgets;
}

export interface PersonPlace {
  id: string;
  /** Where it is, under the data folder. */
  path: string;
  erase(person: ErasedPerson, stores: PersonStores): unknown;
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const gone = (path: string) => rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
const entries = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir) : []);
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** Turn handoffs name their conversation inside the file. */
function removeHandoffs(dir: string, threadIds: ReadonlySet<string>): void {
  for (const name of entries(dir)) {
    if (!name.endsWith(".md")) continue;
    const thread = /^- Thread: (.+)$/m.exec(readFileSync(join(dir, name), "utf8"))?.[1];
    if (thread && threadIds.has(thread)) gone(join(dir, name));
  }
}

/** A copy of the marketplace list: their private ones leave it, a shared one
 * stays without their id. */
function forgetAddedBy(file: string, person: string): void {
  if (!existsSync(file)) return;
  const list = JSON.parse(readFileSync(file, "utf8")) as { marketplaces?: Record<string, { addedBy?: string; visibility?: string }> };
  let changed = false;
  for (const [name, market] of Object.entries(list.marketplaces ?? {})) {
    if (market.addedBy?.toLowerCase() !== person) continue;
    if (market.visibility === "org") delete market.addedBy;
    else delete list.marketplaces![name];
    changed = true;
  }
  if (changed) writeFileAtomic(file, JSON.stringify(list, null, 2), { mode: 0o600 });
}

/** The order matters: what reads the person's own folder runs before it goes,
 * and the folder goes last. */
export const PERSON_PLACES: readonly PersonPlace[] = [
  // ── their own browsers and network ──
  {
    id: "browser-profiles",
    path: "agent-browser-profiles/<hash of the session>/",
    async erase(person, stores) {
      for (const profileId of person.browserProfileIds) {
        const session = browserSessionId("", personalProfilePartition(person.id, profileId), stores.dataDir);
        await stores.closeBrowserSession(session);
        gone(browserProfileDirectory(session, stores.dataDir));
      }
    },
  },
  { id: "tailnet", path: "principals/<id>/bot-tailscale.enc", erase: (person, stores) => stores.leaveTailnet(person.id) },

  // ── work of theirs that would otherwise go on running ──
  { id: "routines", path: "routines.json, routine-watch/ (their bots')", erase: (person, stores) => stores.routines.removeForBots(person.ownedBotIds) },
  { id: "routine-shares", path: "routine-shares.json", erase: (person, stores) => stores.routineShares.forgetPerson(person.id) },
  { id: "webhooks", path: "webhooks.json", erase: (person, stores) => stores.webhooks.removeForBots(person.ownedBotIds) },
  { id: "workflows", path: "workflows/<id>/, workflows/runs/", erase: (person, stores) => stores.workflows.forgetPerson(person.id) },
  { id: "video-jobs", path: "video-jobs/", erase: (person, stores) => stores.videoJobs.forgetPerson(person.id, person.threadIds) },
  { id: "remote-sessions", path: "remote-sessions.json, remote-support/sessions/", erase: (person, stores) => stores.remoteSessions.forgetPerson(person.id) },

  // ── folders and files of their own ──
  {
    id: "uploads",
    path: "attachments/, attachment-uploaders/",
    erase(person, stores) {
      const records = join(stores.dataDir, "attachment-uploaders");
      const attachments = join(stores.dataDir, "attachments");
      const uploader = new AttachmentUploaders(records);
      for (const name of entries(records)) {
        // a file something else still uses stays, and so does who sent it
        if (!uploader.uploadedBy(name, person.id) || stores.attachmentReferenced(name)) continue;
        erasePersonThreadFiles({ folders: [], toolResults: [], attachments: [name], skipped: [] }, attachments);
        gone(join(records, name));
      }
    },
  },
  {
    id: "scheduled-room-messages",
    path: "messages.db (chat_followups)",
    erase: (person) => cancelScheduledRoomMessagesOf(person.id),
  },
  // where they had read to, in the rooms and conversations that stay
  { id: "read-receipts", path: "messages.db (thread_reads)", erase: (person) => forgetThreadReadsOf(personParticipant(person.id)) },
  {
    id: "member-folder",
    path: "person-folders/<hash>/",
    erase: (person, stores) => gone(join(stores.dataDir, "person-folders", sha256(person.id).slice(0, 32))),
  },
  {
    id: "personal-copies",
    path: "personal-copies/<hash>/",
    erase: (person, stores) => gone(join(stores.dataDir, PERSONAL_COPY_DIR, sha256(person.id))),
  },

  // ── what was noticed for them, and how to reach them ──
  { id: "signal-ledger", path: "signal-ledger/<hash>.json", erase: (person, stores) => stores.signalLedger.forgetPerson(person.id) },
  { id: "signal-gate", path: "signal-gate.json", erase: (person, stores) => stores.signalGate.forgetPerson(person.id) },
  { id: "proactive-choices", path: "proactive-choices.json", erase: (person, stores) => stores.proactiveChoices.forgetPerson(person.id) },
  {
    id: "proactive-watches",
    path: "proactive-watch-memory.json",
    erase(person, stores) {
      stores.watchMemory.forget(person.id);
      stores.watchMemory.save();
    },
  },
  {
    id: "proactive-events",
    path: "proactive-proposals.json, proactive-pending.json, proactive-sealed/",
    erase(person, stores) {
      stores.proactiveProposals.forgetPerson(person.id);
      for (const botId of person.ownedBotIds) {
        stores.proactiveProposals.forgetBot(botId);
        stores.proactivePending.forgetBot(botId);
      }
    },
  },
  { id: "ptt-channel", path: "ptt-channels/<id>.json", erase: (person, stores) => stores.ptt.remove(person.id) },
  { id: "reach-me", path: "reach-me.json", erase: (person, stores) => stores.reachMe.removePerson(person.id) },
  { id: "reach-me-codes", path: "reach-me-codes.json", erase: (person, stores) => stores.reachCodes.removePerson(person.id) },
  { id: "reach-me-secrets", path: "reach-me-secrets.enc", erase: (person, stores) => stores.reachSecrets.forgetPerson(person.id, person.botIds) },
  { id: "phone-contacts", path: "phone-line-contacts/contacts.json", erase: (person, stores) => stores.phoneContacts.forgetPerson(person.id) },
  { id: "phone-grants", path: "phone-tools/grants.json", erase: (person, stores) => stores.phoneTools.forgetPerson(person.id) },
  { id: "outbound-calls", path: "outbound-calls.json", erase: (person, stores) => stores.outboundCalls.forgetPerson(person.id) },
  { id: "order-follow-ups", path: "order-follow-ups.json", erase: (person, stores) => stores.orderFollowUps.forgetPerson(person.id) },
  { id: "offline-returns", path: "org-offline-returns.json", erase: (person, stores) => stores.offlineReturns.forgetPerson(person.id) },
  { id: "product-health", path: "perspicax-product-health.json", erase: (person, stores) => stores.productFix.forgetPerson(person.id) },
  {
    id: "roles",
    path: "perspicax-roles.json",
    erase(person, stores) {
      for (const botId of person.ownedBotIds) stores.roleJournal.forgetBot(botId);
      stores.roleJournal.forgetPerson(person.id);
    },
  },

  // ── their computers ──
  { id: "host-computers", path: "host-computers.json", erase: (person, stores) => stores.hostComputers.forgetPerson(person.id) },
  { id: "remote-host-access", path: "remote-host-access.json", erase: (person, stores) => stores.remoteHostAccess.forgetPerson(person.id) },
  { id: "remote-host-teams", path: "remote-host-teams.json", erase: (person, stores) => stores.remoteHostTeams.forgetPerson(person.id) },
  { id: "remote-host-sharing", path: "remote-host-sharing.json", erase: (person, stores) => stores.remoteHostSharing.forgetPerson(person.id) },
  { id: "desktop-computers", path: "desktop-*.json, computer-order.json, lid-handoff/", erase: (person, stores) => stores.desktopBridges.forgetPerson(person.id) },
  { id: "computer-care", path: "computer-maintenance.json", erase: (person, stores) => stores.computerCare.remove(`person:${person.id}`) },
  { id: "local-models", path: "desktop-local-models.json, local-model-endpoint-keys.enc", erase: (person, stores) => stores.desktopModels.forgetPerson(person.id) },

  // ── pages and what they made ──
  { id: "pages", path: "published-pages.json, published-pages/<page>/, published-pages-looks.json, published-pages-design-systems.json", erase: (person, stores) => stores.pages.forgetPerson(person.id) },
  { id: "page-reader-documents", path: "page-store/<page>.json", erase: (person, stores) => stores.pageStore.forgetPerson(person.id) },
  { id: "page-data-approvals", path: "page-data-approvals.json", erase: (person, stores) => stores.pageDataApprovals.forgetPerson(person.id) },
  { id: "page-link-approvals", path: "page-link-approvals.jsonl", erase: (person, stores) => stores.pageLinkApprovals.forgetPerson(person.id) },
  { id: "artifacts", path: "artifacts.json", erase: (person, stores) => stores.artifacts.forgetPerson(person.id) },
  { id: "moved-artifacts", path: "artifacts.json.moved", erase: (person, stores) => forgetPersonMovedArtifacts(join(stores.dataDir, "artifacts.json"), person.id) },
  {
    id: "template-links",
    path: "template-links.json",
    erase(person, stores) {
      for (const link of stores.templateLinks.list(person.id)) stores.templateLinks.revoke(link.id);
    },
  },
  { id: "claude-artifacts", path: "claude-artifacts.json", erase: (person, stores) => stores.claudeArtifacts.forgetPerson(person.id) },
  { id: "cloud-agents", path: "cloud-agents/", erase: (person, stores) => stores.cloudAgents.forgetPerson(person.id) },
  { id: "code-branches", path: "code-branch-archive.json", erase: (person, stores) => stores.branchArchive.forgetPerson(person.id) },

  // ── rules, keys and devices ──
  { id: "owner-approvals", path: "owner-approvals.json", erase: (person, stores) => stores.ownerApprovals.forgetPerson(person.id) },
  { id: "custom-rules", path: "custom-approval-rules.json", erase: (person, stores) => stores.customRules.forgetPerson(person.id) },
  { id: "bot-events", path: "bot-event-subscriptions.json", erase: (person, stores) => stores.botEvents.forgetPerson(person.id) },
  { id: "app-attest", path: "app-attest/<id>.json", erase: (person, stores) => stores.appAttest.removePerson(person.id) },
  { id: "security-keys", path: "security-keys.json", erase: (person, stores) => stores.securityKeys.forgetPerson(person.id) },
  { id: "github-credentials", path: "github-credentials.enc", erase: (person, stores) => stores.githubCredentials.forgetPerson(person.id) },
  { id: "grok-bridge", path: "grok-bridge.json", erase: (person, stores) => stores.grokBridge.forgetPerson(person.id) },
  { id: "grok-bridge-secrets", path: "grok-bridge-secrets.enc", erase: (person, stores) => stores.grokBridgeSecrets.set(person.id, undefined) },
  { id: "connectors", path: "connectors/<id>.json", erase: (person, stores) => stores.connectors.forget(person.id) },
  {
    id: "marketplaces",
    path: "marketplaces/",
    async erase(person, stores) {
      await stores.marketplaces.forgetPerson(person.id);
      // the copies the move into the sealed store left beside it
      for (const name of ["state.json.migrated", "state.json.capabilities-l5.bak"]) forgetAddedBy(join(stores.dataDir, "marketplaces", name), person.id);
    },
  },

  // ── lists, histories and counters in their name ──
  { id: "bot-tasks", path: "bot-tasks.json", erase: (person, stores) => stores.botTasks.forgetPerson(person.id) },
  {
    id: "bot-wizard",
    path: "bot-wizard-drafts.json",
    erase(person, stores) {
      for (const botId of person.ownedBotIds) stores.botWizard.remove(botId);
      stores.botWizard.forgetPerson(person.id);
    },
  },
  { id: "update-history", path: "capability-update-history.json", erase: (person, stores) => stores.updateHistory.forgetPerson(person.id) },
  { id: "section-contexts", path: "section-contexts.json", erase: (person, stores) => stores.sectionContexts.forgetPerson(person.id) },
  { id: "tool-refusals", path: "tool-refusals/refusals.json", erase: (person, stores) => stores.toolRefusals.forgetPerson(person.id) },
  { id: "tool-keep", path: "tool-keep/<bot>/<hash>.json", erase: (person, stores) => stores.toolKeep.forgetPerson(person.id, person.toolServers) },
  { id: "thread-starters", path: "thread-starters.json", erase: (person, stores) => stores.threadStarters.forgetPerson(person.id) },
  { id: "plan-history", path: "usage/plan-history/<hash>.json", erase: (person, stores) => {
    stores.planHistory.forget(person.id);
    stores.planHistory.forget(personPayer(person.id));
  } },
  { id: "limit-holds", path: "limit-holds-<hash>.json", erase: (person, stores) => stores.limitResets.forgetScope(personPayer(person.id)) },
  { id: "limit-failovers", path: "limit-failovers.json", erase: (person, stores) => stores.limitFailover.forgetPerson(person.id) },
  { id: "account-names", path: "account-names.json, removed-accounts.json", erase: (person, stores) => stores.accountNames.forgetPerson(person.id) },
  { id: "lost-engine-access", path: "lost-engine-access.json", erase: (person, stores) => stores.lostEngineAccess.forgetPerson(person.id) },
  { id: "signed-out-holds", path: "signed-out-holds.json", erase: (person, stores) => stores.engineRefusals.forgetPerson(person.id) },
  { id: "team-memory", path: "team-memory.json (their own section)", erase: (person, stores) => stores.teamMemory.clearSection(personMemoryKey(person.id)) },
  { id: "console-mirror", path: "console-memory-mirror/<id>.json", erase: (person, stores) => stores.consoleMirror.forgetPerson(person.id) },
  { id: "feedback", path: "feedback/reports.json", erase: (person, stores) => stores.feedback.forgetPerson(person.id) },
  { id: "listening", path: "listening/<thread>/", erase: (person, stores) => stores.listening.forgetPerson(person.id, person.threadIds) },

  // ── left beside conversations and bots that are gone ──
  {
    id: "turn-files",
    path: "handoffs/, held-steers/<thread>.json, booking-watches/<thread>.json",
    erase(person, stores) {
      removeHandoffs(join(stores.dataDir, "handoffs"), person.threadIds);
      for (const threadId of person.threadIds) {
        if (!SAFE_ID.test(threadId)) continue;
        gone(join(stores.dataDir, "held-steers", `${threadId}.json`));
        gone(join(stores.dataDir, "booking-watches", `${threadId}.json`));
      }
    },
  },
  // what a turn an email or a text woke asked to write for later, still waiting on its card: with their bots and their
  // conversations, on other people's bots too
  { id: "confined-writes", path: "confined-writes.json", erase: (person, stores) => stores.confinedWrites.forget(person.ownedBotIds, person.threadIds) },
  {
    id: "auto-memory",
    path: "claude-auto-memory/<hash of bot and person>/",
    erase(person, stores) {
      for (const botId of person.botIds) gone(compactMemoryDir(stores.dataDir, botId, person.id));
    },
  },
  {
    id: "bot-leftovers",
    path: "bot-preferences.json, background-brief.json, x-accounts.json",
    erase(person, stores) {
      for (const botId of person.ownedBotIds) {
        stores.botPreferences.forgetBot(botId);
        stores.backgroundBriefs.forgetBot(botId);
        stores.xAccounts.forgetBot(botId);
      }
    },
  },
  // #9624: the project folder copies saved for them on bots that stay, set-aside
  // ones too; the folders on their own computers are theirs and stay
  { id: "project-folder-copies", path: "project-folders/<botId>/<hash of the person>/", erase: (person, stores) => removePersonProjectFolders(stores.dataDir, person.id) },
  // the shared Hermes home keeps the last turn's keys; the next turn writes it again
  { id: "shared-engine-keys", path: "engine-policies/hermes-org/.env", erase: (_person, stores) => gone(join(stores.dataDir, "engine-policies", "hermes-org", ".env")) },

  // the copy of an engine home of theirs kept without its tool servers: it links back into it
  {
    id: "engine-home-copies",
    path: "engines/grok-isolated/<hash of the home>/",
    erase(person, stores) {
      const root = join(stores.dataDir, "engines", "grok-isolated");
      const theirs = principalDir(stores.dataDir, person.id) + sep;
      for (const copy of entries(root)) {
        const home = join(root, copy, ".grok");
        const linksToTheirs = entries(home).some((name) => {
          const path = join(home, name);
          return lstatSync(path).isSymbolicLink() && readlinkSync(path).startsWith(theirs);
        });
        if (linksToTheirs) gone(join(root, copy));
      }
    },
  },

  // their engine sign-ins are closed before the folder that holds them goes
  { id: "engine-sign-ins", path: "principals/<id>/ (engines)", erase: (person, stores) => stores.signIns.forgetPerson(person.id) },

  // ── last: their own folder, whole ──
  { id: "principal-folder", path: "principals/<id>/", erase: (person, stores) => { forgetInsightsDisplay(stores.dataDir, person.id); return gone(principalDir(stores.dataDir, person.id)); } },
];

/** What keeps a person's id, or words of theirs, after their account is
 * deleted. Each is deliberate. */
export const KEPT_PLACES: readonly { id: string; path: string; why: string }[] = [
  { id: "principal-record", path: "principals.json", why: "Emptied record (id, sign-in subject, role, dates): keeps the deletion idempotent and resolves references in others' records." },
  { id: "usage", path: "usage/*.jsonl", why: "Billing ledger, no text; the month's spend does not drop." },
  { id: "decisions", path: "decisions/", why: "Audit of approvals, pruned after 180 days; surface conversations are reduced to metadata." },
  { id: "audit", path: "audit, admin activity, problems/, terminal-sessions.jsonl, desktop-bridge-audit.jsonl, remote-session-actions.jsonl", why: "Organization audit and incident trails." },
  { id: "moderation", path: "moderation.json", why: "Reports stay with the administrators; the person's blocks and terms go." },
  { id: "tool-grants", path: "tool-grants.json", why: "Revoked and past grants stay for the audit trail." },
  { id: "shared-history", path: "rooms, others' conversations, shared bots' memory and histories", why: "Shared work: what a shared bot learnt stays with the bot, a room keeps its history." },
  { id: "shared-calendar-calls", path: "calendar-calls.json (others' bots)", why: "A call belongs to its bots and records no person: one with another person's bot stays." },
  { id: "shared-routines", path: "routines.json (others' bots)", why: "A routine belongs to its bot: one on another person's bot stays, whoever edited it last." },
  { id: "files-in-use", path: "attachments/, attachment-uploaders/", why: "A file they sent that a conversation, a picture, a routine or a calendar call that stays still uses." },
  { id: "page-submissions", path: "page-files/ on others' pages, shared page documents", why: "What a reader gave another person's page: its managers read it." },
  { id: "shared-access", path: "bots' grants, rooms' members, section channels", why: "Other people's records that name the person by opaque id only." },
  { id: "project-files", path: "task-workspaces/ and parallel-worktrees/ of their own bots, folders they chose", why: "Project files: deleting a bot keeps them." },
  { id: "organization-settings", path: "config.json", why: "Sign-in lists an administrator manages." },
  { id: "backups", path: ".backups/", why: "Workspace backup and safety copies, restored or removed by an administrator." },
  { id: "erasure-queues", path: "idp-revocations.enc, user-sandbox-deletions.json, account-erasures.json", why: "Finish the revocations, the environment removal and a deletion that stopped part of the way (ids, store names and the paths of files staged for a conversation, gone when it completes)." },
];

/** Erases every place, one after the other: a place that fails never stops the
 * next ones. Answers the ids of the places that failed (never a name or a
 * path of the person's). */
export async function erasePersonPlaces(
  person: ErasedPerson,
  stores: PersonStores,
  warn: (line: string) => void = (line) => console.warn(line),
  /** Test seam only (server/people/account-erasure-stops.ts): called before each place with `place:<id>`. */
  step: (name: string) => void = () => undefined,
): Promise<string[]> {
  const failed: string[] = [];
  for (const place of PERSON_PLACES) {
    try {
      step(`place:${place.id}`);
      await place.erase(person, stores);
    } catch (error) {
      failed.push(place.id);
      warn(`account deletion: ${place.id} was not erased (${error instanceof Error ? error.name : "unknown"})`);
    }
  }
  return failed;
}
