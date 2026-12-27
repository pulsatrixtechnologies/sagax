// Writes, for one person, something in every place the server keeps data per
// person, in the shape each store reads, and answers how to tell whether it is
// still there. One entry per place of the inventory
// (server/people/account-erasure.ts); the guard holds the two lists together.
//
// Written while the server is stopped: it then boots on these files, so each
// store holds them in memory as in real life.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { computerToken } from "../../shared/computer-order.ts";
import { parsePackageDocument } from "../../shared/package-format.ts";
import { browserProfileDirectory, browserSessionId } from "../browser/browser-engine.ts";
import { TemplateLinks } from "../template-links.ts";
import { projectFolderDir } from "../computer/project-folder.ts";
import { compactMemoryDir } from "../context/compact-prompt.ts";
import { resolveVaultKey } from "../mcp/mcp-oauth.ts";
import { personalProfilePartition, PersonSettingsStore } from "../people/person-settings.ts";
import { signalLedgerFileName } from "../proactive/signal-ledger.ts";
import { GithubCredentials } from "../github/github-credentials.ts";
import { GrokBridgeSecrets } from "../grok-bridge/secrets.ts";
import { LocalModelEndpointKeys } from "../desktop/local-model-endpoint-keys.ts";
import { personHandoffRoot } from "../desktop/lid-capture.ts";
import { LID_HANDOFF_DIR_NAME, writeLidHandoff } from "../lid-handoff.ts";
import { ReachMeSecrets } from "../reach-me/secrets.ts";

export interface SeedContext {
  dataDir: string;
  /** The person's principal id. */
  person: string;
  /** A bot this person owns, and one conversation of it. */
  ownedBotId: string;
  ownedThreadId: string;
  /** A bot another person owns. */
  otherBotId: string;
}

/** Whether what a seed wrote is still on disk. */
export type Probe = () => boolean;

export interface PersonSeed {
  /** The inventory place this one fills. */
  place: string;
  seed(context: SeedContext): Probe;
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { mode: 0o600 });
}
function readJson<T>(path: string, fallback: T): T {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) as T : fallback;
}
const holds = (path: string, needle: string): Probe => () => existsSync(path) && readFileSync(path, "utf8").includes(needle);
const there = (...paths: string[]): Probe => () => paths.some((path) => existsSync(path));

/** Change one JSON file, keeping what another person's seed put there. */
function merge<T>(context: SeedContext, name: string, fallback: T, change: (value: T) => void, needle = context.person): Probe {
  const path = join(context.dataDir, name);
  const value = readJson<T>(path, fallback);
  change(value);
  write(path, JSON.stringify(value));
  return holds(path, needle);
}
/** A file of the person's own, with their id in it. */
function own(context: SeedContext, name: string, value: unknown = { person: context.person }): Probe {
  const path = join(context.dataDir, name);
  write(path, typeof value === "string" ? value : JSON.stringify(value));
  return there(path);
}

const uuid = (text: string) => sha256(text).replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, "$1-$2-4$3-8$4-$5");
const NOW = () => Date.now();

const TEMPLATE = parsePackageDocument({
  format: "openmaus.package", version: 2,
  package: {
    id: "support-agent", release: "1.0.0", name: "Support agent", tagline: "A preset.", summary: "Shared.",
    category: "Community", author: { name: "Ada" }, license: "Unspecified", outcomes: ["x"], setupMinutes: 2,
    requirements: { apps: [], capabilities: [] }, agents: [],
    presets: [{ key: "new-bot-defaults", name: "Support agent", description: "Answers tickets", bot: { name: "Sky", soul: "Be kind." } }],
  },
}, { trust: "file" });

export const PERSON_SEEDS: readonly PersonSeed[] = [
  {
    place: "browser-profiles",
    seed({ dataDir, person }) {
      const id = new PersonSettingsStore(dataDir).setBrowserProfiles(person, [{ name: "Work" }]).browserProfiles[0]!.id;
      const dir = browserProfileDirectory(browserSessionId("", personalProfilePartition(person, id), dataDir), dataDir);
      write(join(dir, "Cookies"), person);
      return there(dir);
    },
  },
  {
    place: "tailnet",
    seed: (c) => own(c, `principals/${c.person}/bot-tailscale.enc`, "sealed"),
  },
  // routines and webhooks are made through the API (their files hold more than a row)
  {
    place: "routine-shares",
    seed: (c) => merge<unknown[]>(c, "routine-shares.json", [], (rows) => rows.push({ id: "r1", owner: "someone-else", person: c.person })),
  },
  {
    place: "workflows",
    seed: (c) => {
      const flow = own(c, `workflows/${c.person}/digest.yaml`, "name: digest\nsteps:\n  - prompt: hello\n");
      const run = own(c, `workflows/runs/wf_${sha256(c.person).slice(0, 16)}.json`, { id: `wf_${sha256(c.person).slice(0, 16)}`, name: "digest", scopeKey: c.person, steps: [], index: 0, status: "waiting", approval: { prompt: "go?" }, updatedAt: NOW() });
      return () => flow() || run();
    },
  },
  {
    place: "video-jobs",
    seed(c) {
      const id = uuid(`video${c.person}`);
      return own(c, `video-jobs/${id}.json`, { id, scope: { botId: c.otherBotId, threadId: "video-thread", principalId: c.person }, identity: c.person, inputHash: "h", payer: "personal", status: "completed", published: true, createdAt: NOW(), updatedAt: NOW() });
    },
  },
  {
    place: "remote-sessions",
    seed(c) {
      const row = merge<{ sessions: unknown[] }>(c, "remote-sessions.json", { sessions: [] }, (file) => file.sessions.push({
        id: uuid(`session${c.person}`), botId: c.ownedBotId, threadId: c.ownedThreadId, principalId: c.person, code: sha256(c.person).slice(0, 8), os: "linux", elevated: false,
        endAt: new Date(NOW() + 3_600_000).toISOString(), state: "ended", createdAt: NOW(),
      }));
      return row;
    },
  },
  {
    place: "uploads",
    seed(c) {
      const name = `${uuid(`upload${c.person}`)}.txt`;
      const file = own(c, `attachments/${name}`, "a file they sent and never attached");
      const record = own(c, `attachment-uploaders/${name}`, c.person);
      return () => file() || record();
    },
  },
  // scheduled room messages live in the database: their own test
  { place: "member-folder", seed: (c) => own(c, `person-folders/${sha256(c.person).slice(0, 32)}/notes.txt`, "mine") },
  { place: "personal-copies", seed: (c) => own(c, `personal-copies/${sha256(c.person)}/folder-work.json`, { person: c.person, kind: "folder", name: "work", at: NOW(), files: [] }) },
  {
    place: "signal-ledger",
    seed: (c) => own(c, `signal-ledger/${signalLedgerFileName(c.person)}`, { version: 1, person: c.person, entries: [] }),
  },
  { place: "signal-gate", seed: (c) => merge<{ people: Record<string, unknown> }>(c, "signal-gate.json", { people: {} }, (f) => { f.people[c.person] = { day: "2026-01-01", sent: 1, held: [{ at: NOW(), title: "t", body: "b" }] }; }) },
  { place: "proactive-choices", seed: (c) => merge<{ version: 1; since: number; people: Record<string, unknown> }>(c, "proactive-choices.json", { version: 1, since: NOW(), people: {} }, (f) => { f.people[c.person] = {}; }) },
  { place: "proactive-watches", seed: (c) => merge<{ version: 2; people: Record<string, unknown>; pauses: Record<string, unknown> }>(c, "proactive-watch-memory.json", { version: 2, people: {}, pauses: {} }, (f) => { f.pauses[c.person] = { mail: "no-product" }; }) },
  {
    place: "proactive-events",
    seed: (c) => merge<{ version: 1; proposals: unknown[] }>(c, "proactive-proposals.json", { version: 1, proposals: [] }, (f) => f.proposals.push({
      id: uuid(`proposal${c.person}`), botId: c.otherBotId, threadId: "t", events: [], createdAt: NOW(), choice: { person: c.person, domain: "mail", watches: [], others: [] },
    })),
  },
  { place: "ptt-channel", seed: (c) => own(c, `ptt-channels/${c.person}.json`, { version: 1, channel: { token: sha256(c.person), channelId: uuid(c.person), botId: c.otherBotId, environment: "sandbox", appVersion: "1", updatedAt: NOW() } }) },
  { place: "reach-me", seed: (c) => merge<{ version: 1; entries: unknown[] }>(c, "reach-me.json", { version: 1, entries: [] }, (f) => f.entries.push({ person: c.person, botId: c.otherBotId, settings: { channels: ["push"] }, updatedAt: NOW() })) },
  { place: "reach-me-codes", seed: (c) => merge<{ version: 1; codes: unknown[] }>(c, "reach-me-codes.json", { version: 1, codes: [] }, (f) => f.codes.push({ code: "ABCD", person: c.person, botId: c.otherBotId, threadId: "t", requestId: `r-${c.person}`, kind: "approval", channels: [], createdAt: NOW(), expiresAt: NOW() + 3_600_000 })) },
  {
    place: "reach-me-secrets",
    seed({ dataDir, person, otherBotId }) {
      const secrets = () => new ReachMeSecrets(dataDir, () => resolveVaultKey(dataDir));
      secrets().setTelegramToken(person, otherBotId, `123456789:${"a".repeat(35)}`);
      return () => secrets().telegramToken(person, otherBotId) !== undefined;
    },
  },
  { place: "phone-contacts", seed: (c) => merge<{ version: 1; people: Record<string, unknown> }>(c, "phone-line-contacts/contacts.json", { version: 1, people: {} }, (f) => { f.people[c.person] = { noticeUnknown: false, contacts: [{ number: "+15550100000", persona: "friend", language: "en", hideOwnerName: false, summarizeToOwner: true }] }; }) },
  { place: "phone-grants", seed: (c) => merge<{ version: 1; people: Record<string, unknown> }>(c, "phone-tools/grants.json", { version: 1, people: {} }, (f) => { f.people[c.person] = { [c.otherBotId]: ["location"] }; }) },
  {
    place: "outbound-calls",
    seed: (c) => merge<{ version: 1; records: Record<string, unknown>; stopped: Record<string, string[]>; standing: Record<string, string[]> }>(c, "outbound-calls.json", { version: 1, records: {}, stopped: {}, standing: {} }, (f) => {
      f.stopped[c.person] = ["+15550100001"];
      f.standing[c.person] = ["+15550100002"];
    }),
  },
  { place: "order-follow-ups", seed: (c) => merge<{ version: 1; rows: unknown[] }>(c, "order-follow-ups.json", { version: 1, rows: [] }, (f) => f.rows.push({ principalId: c.person, purchaseId: "p", botId: c.otherBotId, threadId: "t", dueAt: NOW() + 86_400_000, orderedAt: NOW() })) },
  {
    place: "offline-returns",
    seed: (c) => merge<{ version: 1; proposals: unknown[] }>(c, "org-offline-returns.json", { version: 1, proposals: [] }, (f) => f.proposals.push({
      id: uuid(`offline${c.person}`), botId: c.otherBotId, ownerUserId: c.person, status: "pending", takenAt: NOW(), conversation: [{ role: "user", text: "while offline", at: NOW() }], notes: [],
    })),
  },
  { place: "product-health", seed: (c) => merge<{ version: 1; states: unknown[] }>(c, "perspicax-product-health.json", { version: 1, states: [] }, (f) => f.states.push({ at: NOW(), eventId: `e-${c.person}`, receivedAt: NOW(), told: true, change: { principalId: c.person, key: "product:demo", failing: false, kind: "product_health", at: new Date().toISOString() } })) },
  { place: "roles", seed: (c) => merge<{ v: 1; refusals: unknown[]; transitions: unknown[]; rules: Record<string, unknown>; roles: Record<string, unknown> }>(c, "perspicax-roles.json", { v: 1, refusals: [], transitions: [], rules: {}, roles: {} }, (f) => { f.roles[c.person] = [{ slug: "tech", name: "Tech" }]; }) },
  { place: "host-computers", seed: (c) => merge<{ people: Record<string, unknown> }>(c, "host-computers.json", { people: {} }, (f) => { f.people[c.person] = { hosts: {}, bots: {}, pending: {} }; }) },
  { place: "remote-host-access", seed: (c) => merge<{ version: 1; hosts: unknown[] }>(c, "remote-host-access.json", { version: 1, hosts: [] }, (f) => f.hosts.push({ hostId: `h_${sha256(c.person).slice(0, 32)}`, principalId: c.person, access: "ask", setAt: NOW() })) },
  { place: "remote-host-teams", seed: (c) => merge<{ version: 1; hosts: unknown[] }>(c, "remote-host-teams.json", { version: 1, hosts: [] }, (f) => f.hosts.push({ hostId: `h_${sha256(c.person).slice(0, 32)}`, principalId: c.person, section: "Ops", assignedAt: NOW() })) },
  { place: "remote-host-sharing", seed: (c) => merge<{ version: 1; scopes: unknown[]; shares: unknown[] }>(c, "remote-host-sharing.json", { version: 1, scopes: [], shares: [] }, (f) => f.shares.push({ hostId: `h_${sha256(c.person).slice(0, 32)}`, owner: c.person, kind: "team", targetId: "team-1", sharedAt: NOW() })) },
  {
    place: "desktop-computers",
    seed: (c) => {
      const names = merge<Record<string, string>>(c, "desktop-computer-names.json", {}, (f) => { f[`${c.person}\nhost:laptop`] = "My laptop"; });
      const devices = merge<Record<string, unknown>>(c, "desktop-devices.json", {}, (f) => { f[`${c.person}\nlaptop`] = { name: "laptop", platform: "darwin", lastSeenAt: NOW() }; });
      const order = merge<{ people: Record<string, string[]> }>(c, "computer-order.json", { people: {} }, (f) => { f.people[c.person] = [computerToken("laptop")]; });
      // A file a bot was writing when that laptop went to sleep (#8850).
      const person = c.person.trim().toLowerCase();
      const asleep = writeLidHandoff({
        handoffRoot: join(personHandoffRoot(join(c.dataDir, LID_HANDOFF_DIR_NAME), person), c.ownedThreadId), computerId: sha256(c.person).slice(0, 16), now: () => new Date(),
        work: { turnId: "seed-1", threadId: c.ownedThreadId, partialResult: "", workspaceFiles: [{ path: "f1", text: "kept while the lid was closed\n" }], jobQueue: [] },
        person, botId: c.ownedBotId, sequence: 1, returns: [{ path: "f1", to: "/Users/person/notes.txt" }],
      });
      return () => names() || devices() || order() || existsSync(asleep.directory);
    },
  },
  { place: "computer-care", seed: (c) => merge<{ version: 1; computers: Record<string, unknown> }>(c, "computer-maintenance.json", { version: 1, computers: {} }, (f) => { f.computers[`person:${c.person}`] = { schedule: { enabled: false, days: [0], hour: 3, windowHours: 2, timeZone: "UTC" } }; }) },
  {
    place: "local-models",
    seed(c) {
      const settings = merge<{ people: Record<string, unknown> }>(c, "desktop-local-models.json", { people: {} }, (f) => { f.people[c.person] = { expose: false, share: false, shareWith: { people: [], teams: [] }, endpoints: [] }; });
      const keys = () => new LocalModelEndpointKeys(c.dataDir);
      keys().apply(c.person, [["desk1", "local-key"]]);
      return () => settings() || keys().ids(c.person).length > 0;
    },
  },
  {
    place: "pages",
    seed: (c) => merge<{ version: 1; looks: Record<string, unknown> }>(c, "published-pages-looks.json", { version: 1, looks: {} }, (f) => { f.looks[c.person] = { light: { "--color-app": "#f6f6f6" } }; }),
  },
  {
    place: "page-reader-documents",
    seed: (c) => merge<Record<string, Record<string, unknown>>>(c, "page-store/sharedpage01.json", {}, (f) => {
      (f.answers ??= {})[`${c.person}\u0000a`] = { id: "a", value: "private answer", by: c.person, at: NOW(), scope: "reader" };
    }),
  },
  { place: "page-data-approvals", seed: (c) => merge<unknown[]>(c, "page-data-approvals.json", [], (rows) => rows.push({ person: c.person, pageId: "sharedpage01", source: "tickets", at: NOW() })) },
  {
    place: "page-link-approvals",
    seed(c) {
      const path = join(c.dataDir, "page-link-approvals.jsonl");
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `${JSON.stringify({ op: "allow", person: c.person, pageId: "sharedpage01", origin: "https://example.com", at: NOW() })}\n`, { flag: "a" });
      return holds(path, c.person);
    },
  },
  {
    // an artifact of an earlier release: the start moves it into the pages
    place: "artifacts",
    seed: (c) => { const stored = merge<{ version: 1; artifacts: unknown[] }>(c, "artifacts.json", { version: 1, artifacts: [] }, (f) => f.artifacts.push({
      id: `art_${sha256(`artifact${c.person}`).slice(0, 24)}`, botId: c.otherBotId, threadId: "t", title: "Board", html: "<p>mine</p>", refresh: {}, rev: 1, ownerPrincipalId: c.person, createdAt: NOW(), updatedAt: NOW(),
    })); const page = holds(join(c.dataDir, "published-pages.json"), c.person); return () => stored() || page(); },
  },
  { place: "moved-artifacts", seed: (c) => merge<{ version: 1; artifacts: unknown[] }>(c, "artifacts.json.moved", { version: 1, artifacts: [] }, (f) => f.artifacts.push({ id: `old-${c.person}`, ownerPrincipalId: c.person, content: "<p>old</p>" })) },
  {
    place: "template-links",
    seed({ dataDir, person }) {
      const links = () => new TemplateLinks(dataDir);
      links().create(TEMPLATE, { createdBy: person });
      return () => links().list(person).length > 0;
    },
  },
  { place: "claude-artifacts", seed: (c) => merge<{ artifacts: unknown[]; routines: Record<string, string> }>(c, "claude-artifacts.json", { artifacts: [], routines: {} }, (f) => f.artifacts.push({ principalId: c.person, botId: c.otherBotId, url: "https://example.com/a", title: "A", seenAt: new Date().toISOString() })) },
  {
    place: "cloud-agents",
    seed: (c) => merge<{ version: 1; agents: unknown[] }>(c, "cloud-agents/records.json", { version: 1, agents: [] }, (f) => f.agents.push({
      id: `ca_${uuid(`cloud${c.person}`)}`, botId: c.otherBotId, threadId: "t", principalId: c.person, provider: "cursor", externalId: "x1", name: "run", status: "finished",
      createdAt: NOW(), updatedAt: NOW(), startedAt: NOW(), repos: [], gitBranches: [], archived: false, completionNotified: true,
    })),
  },
  { place: "code-branches", seed: (c) => merge<Record<string, unknown>>(c, "code-branch-archive.json", {}, (f) => { f[c.person] = { [c.otherBotId]: { "repo:branch": NOW() } }; }) },
  { place: "owner-approvals", seed: (c) => merge<{ version: 1; rules: unknown[]; modes: Record<string, unknown>; defaults: Record<string, string> }>(c, "owner-approvals.json", { version: 1, rules: [], modes: {}, defaults: {} }, (f) => { f.defaults[c.person] = "auto"; }) },
  {
    place: "custom-rules",
    seed: (c) => merge<{ version: 1; rules: unknown[]; org: { rules: unknown[]; alwaysAllow: boolean } }>(c, "custom-approval-rules.json", { version: 1, rules: [], org: { rules: [], alwaysAllow: true } }, (f) => f.rules.push({
      id: `rule-${sha256(c.person).slice(0, 8)}`, ownerId: c.person, botId: null, when: "sending mail", behavior: "ask", riskScope: [], enabled: true, createdAt: NOW(), updatedAt: NOW(),
    })),
  },
  { place: "bot-events", seed: (c) => merge<{ version: 1; subscriptions: unknown[] }>(c, "bot-event-subscriptions.json", { version: 1, subscriptions: [] }, (f) => f.subscriptions.push({ id: uuid(`sub${c.person}`), botId: c.otherBotId, ownerId: c.person, events: ["run.failed"], target: { kind: "url", url: "https://example.com/hook" }, secret: "whsec_test", createdAt: NOW() })) },
  { place: "app-attest", seed: (c) => own(c, `app-attest/${c.person}.json`, { version: 1, devices: [{ keyId: "k", publicKeyPem: "pem", environment: "development", counter: 0, appVersion: "1", deviceName: "phone", registeredAt: NOW(), lastAssertedAt: null }] }) },
  { place: "security-keys", seed: (c) => merge<{ version: 1; people: Record<string, unknown> }>(c, "security-keys.json", { version: 1, people: {} }, (f) => { f.people[c.person] = { userHandle: sha256(c.person), credentials: [], classes: [] }; }) },
  {
    place: "github-credentials",
    seed({ dataDir, person }) {
      const store = () => new GithubCredentials(dataDir, () => resolveVaultKey(dataDir));
      store().change(person, { op: "add", label: "work", token: `ghp_${"a".repeat(36)}` });
      return () => store().automatic(person).length > 0;
    },
  },
  { place: "grok-bridge", seed: (c) => merge<{ version: 1; links: Record<string, unknown>; byLinkId: Record<string, string>; leases: object; deadLetters: unknown[]; audit: unknown[]; runtime: Record<string, unknown> }>(c, "grok-bridge.json", { version: 1, links: {}, byLinkId: {}, leases: {}, deadLetters: [], audit: [], runtime: {} }, (f) => {
    const linkId = `link-${sha256(c.person).slice(0, 8)}`;
    f.links[c.person] = { linkId, webhookUrl: "https://example.com/grok", enabled: false, bots: [], mayCallOwner: false, mayTextOwner: false, updatedAt: NOW() };
    f.byLinkId[linkId] = c.person;
  }) },
  {
    place: "grok-bridge-secrets",
    seed({ dataDir, person }) {
      const secrets = () => new GrokBridgeSecrets(dataDir, () => resolveVaultKey(dataDir));
      secrets().set(person, "k".repeat(40));
      return () => secrets().has(person);
    },
  },
  { place: "connectors", seed: (c) => own(c, `connectors/${c.person}.json`, { version: 1, accounts: [] }) },
  // the copy the move into the sealed store left: it still names who added each one
  { place: "marketplaces", seed: (c) => merge<{ version: 1; marketplaces: Record<string, unknown>; installed: object }>(c, "marketplaces/state.json.migrated", { version: 1, marketplaces: {}, installed: {} }, (f) => { f.marketplaces[`mine-${sha256(c.person).slice(0, 6)}`] = { source: "https://example.com/market.git", addedBy: c.person, visibility: "private", addedAt: NOW(), updatedAt: NOW() }; }) },
  { place: "bot-tasks", seed: (c) => merge<{ version: 1; tasks: unknown[] }>(c, "bot-tasks.json", { version: 1, tasks: [] }, (f) => f.tasks.push({ id: `task_${sha256(c.person).slice(0, 24)}`, botId: c.otherBotId, ownerId: c.person, title: "Call the supplier", state: "doing", createdAt: NOW(), updatedAt: NOW() })) },
  { place: "bot-wizard", seed: (c) => merge<{ version: 1; drafts: Record<string, unknown> }>(c, "bot-wizard-drafts.json", { version: 1, drafts: {} }, (f) => { const botId = `draft-${sha256(c.person).slice(0, 12)}`; f.drafts[botId] = { botId, owner: c.person, origin: "new", mode: "guided", step: "identity", visited: [], skipped: [], roleId: "", answers: { tone: "", language: "", does: "", never: "", speech: "" }, rules: {}, routines: [], status: "draft", createdAt: NOW(), updatedAt: NOW() }; }) },
  { place: "update-history", seed: (c) => merge<{ version: 1; people: Record<string, unknown> }>(c, "capability-update-history.json", { version: 1, people: {} }, (f) => { f.people[c.person] = [{ kind: "plugin", name: "demo", at: NOW() }]; }) },
  { place: "section-contexts", seed: (c) => merge<{ version: 1; sections: string[]; contexts: Record<string, unknown> }>(c, "section-contexts.json", { version: 1, sections: [], contexts: {} }, (f) => { f.contexts[`${c.person}/sec_${uuid(c.person)}`] = { text: "our team notes", updatedAt: NOW() }; }) },
  { place: "tool-refusals", seed: (c) => merge<{ version: 1; refusals: unknown[]; told: unknown[] }>(c, "tool-refusals/refusals.json", { version: 1, refusals: [], told: [] }, (f) => f.refusals.push({ person: c.person, connector: "x", tool: "post", reason: "scope", detail: "no", at: NOW() })) },
  { place: "tool-keep", seed: (c) => own(c, `tool-keep/${sha256(c.otherBotId).slice(0, 40)}/${sha256(c.person).slice(0, 40)}.json`, { v: 1 }) },
  { place: "thread-starters", seed: (c) => merge<Record<string, string>>(c, "thread-starters.json", {}, (f) => { f[uuid(`starter${c.person}`)] = c.person; }) },
  { place: "plan-history", seed: (c) => own(c, `usage/plan-history/${sha256(c.person).slice(0, 32)}.json`, { version: 1, updatedAt: null, accounts: [], periods: [] }) },
  { place: "limit-holds", seed: (c) => own(c, `limit-holds-${sha256(`person:${c.person}`).slice(0, 16)}.json`, { checkedAt: NOW(), providers: [] }) },
  { place: "limit-failovers", seed: (c) => merge<{ failovers: unknown[]; blocks: unknown[]; resumes: unknown[]; fired: unknown[] }>(c, "limit-failovers.json", { failovers: [], blocks: [], resumes: [], fired: [] }, (f) => f.blocks.push({ key: `${c.person}\u0000claude`, until: NOW() + 3_600_000 })) },
  {
    place: "account-names",
    seed: (c) => {
      const names = merge<Record<string, unknown>>(c, "account-names.json", {}, (f) => { f[c.person] = { claude: "My plan" }; });
      const removed = merge<Record<string, unknown>>(c, "removed-accounts.json", {}, (f) => { f[c.person] = ["codex"]; });
      return () => names() || removed();
    },
  },
  { place: "lost-engine-access", seed: (c) => merge<unknown[]>(c, "lost-engine-access.json", [], (rows) => rows.push({ botId: c.otherBotId, cause: "key_refused", engine: "claude", person: c.person, at: NOW() })) },
  { place: "signed-out-holds", seed: (c) => merge<unknown[]>(c, "signed-out-holds.json", [], (rows) => rows.push({ engine: "claude", account: JSON.stringify(["own", c.person, ""]), at: NOW() })) },
  {
    place: "team-memory",
    seed: (c) => merge<{ version: 1; sections: Record<string, unknown[]> }>(c, "team-memory.json", { version: 1, sections: {} }, (f) => {
      f.sections[`person:${c.person}`] = [{ id: uuid(`memory${c.person}`), kind: "person", name: "Sam", detail: "a colleague", aliases: [], status: "accepted", source: { botId: c.otherBotId, botName: "B", threadId: "t", at: NOW() }, updatedAt: NOW() }];
    }, `person:${c.person}`),
  },
  { place: "console-mirror", seed: (c) => own(c, `console-memory-mirror/${c.person}.json`, { version: 1, entries: {} }) },
  { place: "feedback", seed: (c) => merge<unknown[]>(c, "feedback/reports.json", [], (rows) => rows.push({ id: uuid(`report${c.person}`), owner: c.person, botId: c.otherBotId, threadId: "t", status: "cancelled", at: NOW(), lang: "en", report: { title: "x", body: "y" }, text: "what they wrote" })) },
  {
    place: "listening",
    seed: (c) => {
      const id = `ls_${sha256(c.person).slice(0, 20)}`;
      return own(c, `listening/others-thread/${id}.json`, { id, botId: c.otherBotId, principalId: c.person, threadId: "others-thread", state: "ended", startedAt: NOW(), sources: { microphone: true, computer: false }, speakers: [], lines: [{ seq: 1, at: NOW(), speaker: "me", text: "spoken words" }] });
    },
  },
  {
    place: "turn-files",
    seed: (c) => {
      const handoff = own(c, `handoffs/cap-${c.ownedThreadId.slice(0, 8)}-turn-1.md`, `# Handoff\n\n- Thread: ${c.ownedThreadId}\n\nwhat they asked\n`);
      const steer = own(c, `held-steers/${c.ownedThreadId}.json`, []);
      const watch = own(c, `booking-watches/${c.ownedThreadId}.json`, {});
      return () => handoff() || steer() || watch();
    },
  },
  {
    place: "auto-memory",
    seed: (c) => {
      const dir = compactMemoryDir(c.dataDir, c.otherBotId, c.person);
      write(join(dir, "MEMORY.md"), "- notes about them\n");
      return there(dir);
    },
  },
  {
    place: "bot-leftovers",
    seed: (c) => {
      const prefs = merge<{ version: 1; bots: unknown[] }>(c, "bot-preferences.json", { version: 1, bots: [] }, (f) => f.bots.push({ botId: c.ownedBotId, items: [] }), c.ownedBotId);
      const accounts = merge<Record<string, unknown>>(c, "x-accounts.json", {}, (f) => { f[c.ownedBotId] = { handle: "me" }; }, c.ownedBotId);
      return () => prefs() || accounts();
    },
  },
  {
    place: "project-folder-copies",
    // on a bot that stays: the current copy and one set aside
    seed(c) {
      const dir = projectFolderDir(c.dataDir, c.person, c.otherBotId);
      const copies = [dir, `${dir}-1700000000000`];
      for (const copy of copies) write(join(copy, "state.json"), JSON.stringify({ name: "Project", path: "", files: {}, computers: {} }));
      return there(...copies);
    },
  },
  { place: "shared-engine-keys", seed: (c) => own(c, "engine-policies/hermes-org/.env", `KEY_OF=${c.person}\n`) },
  {
    place: "engine-home-copies",
    seed(c) {
      const source = join(c.dataDir, "principals", c.person, "grok", ".grok", "auth.json");
      write(source, c.person);
      const copy = join(c.dataDir, "engines", "grok-isolated", sha256(c.person).slice(0, 16), ".grok");
      mkdirSync(copy, { recursive: true });
      symlinkSync(source, join(copy, "auth.json"));
      return there(join(copy));
    },
  },
  { place: "engine-sign-ins", seed: (c) => own(c, `principals/${c.person}/claude/.pulsabot-login.json`, {}) },
  {
    place: "principal-folder",
    // any file of theirs, one no code knows of included
    seed: (c) => {
      new PersonSettingsStore(c.dataDir).setAboutMe(c.person, "About me: text they wrote");
      const unknown = own(c, `principals/${c.person}/added-later/anything.json`);
      return () => unknown() || existsSync(join(c.dataDir, "principals", c.person));
    },
  },
];

/** Places seeded elsewhere: through the API, or in the database. */
export const SEEDED_ELSEWHERE: readonly string[] = ["routines", "webhooks", "scheduled-room-messages", "read-receipts", "confined-writes"];
