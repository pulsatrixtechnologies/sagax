// @ts-nocheck
/** Team storage and team memory scoping (#2045, #4460). Pure move from
 * server/index.ts: the store, the people, the section channels and the team
 * memory come through the leaf host; the key shapes are imported. */
import type { RequestAuth } from "../auth/request-auth.ts";
import type { TeamMemoryEntry } from "../memory/team-memory.ts";
import { teamMemoryScope, teamMemoryWording, UNCLAIMED_MEMORY_KEY, type TeamMemoryScope } from "../memory/team-memory-scope.ts";
import { type SectionChannels, type SectionOwnerEvidence, type SectionRecord, UNCLAIMED_OWNER } from "../rooms/section-channels.ts";
import { parseTeamDataKey, sectionContextKey, sectionContextLabel, teamDataKey } from "../rooms/section-context.ts";
export type Host = Record<string, any>;

/** Everything the routes and the prompt builders of server/index.ts reach
 * for team storage and team memory scoping. */
export function createTeamMemoryScope(getHost: () => Host): Record<string, any> {
/** #2045 isolation: what each person keeps in their own synced
 * preferences, read for evidence of who owns a team. */
function sectionPreferenceOwners(name: string, key: "sagax.sidebarSections.v1" | "openmausbot.sidebarSectionOrder.v1"): string[] {
  const host = getHost();
  const owners: string[] = [];
  for (const person of host.principals.list()) {
    let raw: string | undefined;
    try { raw = host.userPreferenceStore.get(person.id).preferences[key]; } catch { continue; }
    if (!raw) continue;
    try {
      const value: unknown = JSON.parse(raw);
      const found = key === "sagax.sidebarSections.v1"
        ? Array.isArray((value as { sections?: unknown })?.sections) && ((value as { sections: Array<{ name?: unknown; items?: unknown }> }).sections)
          .some((section) => typeof section?.name === "string" && section.name.trim() === name
            // a section the old seed copied from someone else's room holds only
            // that room: it is no evidence (personal-sections.ts, #2045)
            && (!Array.isArray(section.items) || section.items.length === 0 || section.items.some((item) => ownsSectionItem(person.id, item))))
        : Array.isArray(value) && value.includes(`section:${name}`);
      if (found) owners.push(person.id);
    } catch { /* not JSON: no evidence */ }
  }
  return owners;
}
function ownsSectionItem(principalId: string, item: unknown): boolean {
  const host = getHost();
  if (typeof item !== "string") return false;
  const me = principalId.trim().toLowerCase();
  if (item.startsWith("bot:")) {
    const bot = host.store.bot(item.slice(4));
    return Boolean(bot) && host.effectiveBotOwner(bot!).trim().toLowerCase() === me;
  }
  if (item.startsWith("group:")) {
    const group = host.store.groups.find((candidate) => candidate.id === item.slice(6));
    return Boolean(group) && (host.groupOwnerId(group!) ?? "").trim().toLowerCase() === me;
  }
  return false;
}
const single = (owners: Iterable<string>): string | null => {
  const distinct = [...new Set([...owners].map((owner) => owner.trim()))];
  return distinct.length === 1 ? distinct[0]! : null;
};
/** #2045 isolation: who owns a team name that has no record yet: the owner
 * of most of its bots; else its creator in the audit log; else the one
 * person who keeps it in their own sections, then in their own sidebar
 * order. Nobody (null): the record is unclaimed and nobody lists it. Never
 * the first admin, which listed every other person's empty team for them. */
function sectionMigrationOwner(name: string): string | null {
  const host = getHost();
  const bots = host.store.bots.filter((bot) => host.sectionKey(bot.section) === name).map((bot) => ({ ownerPrincipalId: host.effectiveBotOwner(bot), createdAt: typeof bot.createdAt === "number" ? bot.createdAt : 0 }));
  return host.migrationOwner(bots)
    ?? single(host.sectionChannels?.creatorsOfName(name) ?? [])
    ?? single(sectionPreferenceOwners(name, "sagax.sidebarSections.v1"))
    ?? single(sectionPreferenceOwners(name, "openmausbot.sidebarSectionOrder.v1"));
}
/** #2045 isolation: the evidence verifyOwners weighs, once at boot. The
 * creators are kept with the records (#3545), never read from the log here. */
function sectionOwnerEvidence(channels: SectionChannels): SectionOwnerEvidence {
  const host = getHost();
  const lower = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();
  const holds = (record: SectionRecord, item: { section?: string; sectionId?: string }, owner: string | null | undefined) =>
    item.sectionId ? item.sectionId === record.id : host.sectionKey(item.section) === record.name && lower(owner) === lower(record.ownerPrincipalId);
  return {
    inUse: (record) => host.store.bots.some((bot) => holds(record, bot, host.effectiveBotOwner(bot))) || host.store.groups.some((group) => holds(record, group, host.groupOwnerId(group))),
    creatorOf: (record) => channels.creatorOf(record.id),
    personalOwners: (name) => sectionPreferenceOwners(name, "sagax.sidebarSections.v1"),
    orderOwners: (name) => sectionPreferenceOwners(name, "openmausbot.sidebarSectionOrder.v1"),
  };
}
/** Sections are personal (section-channels.ts header): once, every legacy
 * shared section becomes the bot grants it stood for, so nobody loses a bot
 * they opened through it. A grant already as high is kept as it is; the
 * records stay on disk. */
/** The store's section names, every one with its record. */
function orgSectionNames(): string[] {
  const host = getHost();
  const names = host.store.sections;
  host.sectionChannels?.migrate(names, sectionMigrationOwner);
  return names;
}
/** #2045: team instructions / memory storage key for a display name. */
function teamStorageKeyFor(sectionName: string | null | undefined, ownerPrincipalId?: string | null): string {
  const host = getHost();
  const name = sectionContextKey(sectionName);
  if (!name) return "";
  if (!host.sectionChannels || !ownerPrincipalId?.trim()) return name;
  const record = host.sectionChannels.byNameForOwner(name, ownerPrincipalId);
  return record ? teamDataKey(record.ownerPrincipalId, record.id) : name;
}

function teamStorageKeyForAuth(auth: RequestAuth, sectionName: string): string {
  const host = getHost();
  const owner = auth.kind === "session" ? auth.session.principalId?.trim() || host.localPrincipalId() : host.localPrincipalId();
  return teamStorageKeyFor(sectionName, owner);
}

/** #4460: a server several people use (teamMemoryShared: an organization
 * server, or a workspace with members) keeps no team memory between people:
 * each person's bots read that person's own
 * (server/memory/team-memory-scope.ts). Shared memory is the organization
 * console's teams; a workspace with no console keeps none. */
function teamMemoryPersonScoped(): boolean {
  const host = getHost();
  return host.teamMemoryShared();
}
/** #4460: the person a team memory prompt names, their organization teams
 * by name, and whether a console keeps team memory. */
function teamMemoryPerson(principalId: string): { name: string; teams: string[]; console: boolean } {
  const host = getHost();
  const person = host.principals.byId(principalId);
  const name = person?.name?.trim() || person?.login?.trim() || person?.email?.trim() || "this person";
  const teams = (person?.teams ?? []).map((team) => host.orgTeams.name(team.id) ?? team.id);
  return { name, teams, console: host.IDENTITY.kind === "perspicax" };
}
/** #4460: who reads the entries kept aside when they left a shared memory
 * with no known author: they were the whole server's, so its admins. */
function teamMemoryUnclaimedReader(auth: RequestAuth): boolean {
  const host = getHost();
  if (auth.kind === "loopback") return auth.trust !== "service";
  return auth.scopes.includes("admin") && (host.IDENTITY.kind !== "perspicax" || host.orgAdminCaller(auth));
}
/** #4460: shared keys left from before (a section, General) move to their
 * authors' own memory on an organization server. */
function scopeTeamMemoryToPeople(): void {
  const host = getHost();
  if (!teamMemoryPersonScoped() || !host.teamMemory.hasSharedKeys()) return;
  const authorOf = (key: string, entry: TeamMemoryEntry): string | null => {
    const bot = entry.source.botId ? host.store.bot(entry.source.botId) : undefined;
    if (bot) return host.effectiveBotOwner(bot);
    const team = parseTeamDataKey(key);
    if (team && team.ownerPrincipalId !== UNCLAIMED_OWNER) return team.ownerPrincipalId;
    if (!key || !host.sectionChannels) return null;
    const records = host.sectionChannels.list().filter((record) => record.name === key && record.ownerPrincipalId !== UNCLAIMED_OWNER);
    return records.length === 1 ? records[0]!.ownerPrincipalId : null;
  };
  const labelOf = (key: string) => {
    const team = parseTeamDataKey(key);
    const record = team && host.sectionChannels ? host.sectionChannels.byId(team.sectionId) : null;
    return record?.name ?? sectionContextLabel(key);
  };
  try {
    const { moved, unclaimed } = host.teamMemory.scopeToPeople(authorOf, labelOf);
    if (moved.length || unclaimed) {
      const people = new Set(moved.map((row) => row.person)).size;
      console.log(`team memory: ${moved.length} shared entr${moved.length === 1 ? "y" : "ies"} moved to ${people} author(s)' own memory; ${unclaimed} without a known author listed for the admins, read by no bot`);
    }
  } catch (error) {
    console.error(`[team-memory] Could not move shared team memory to its authors: ${(error as Error).message}`);
  }
}
/** #4460: the team memory a bot reads and writes (server/memory/team-memory-scope.ts). */
function teamMemoryForBot(bot: { section?: string; sectionId?: string; ownerUserId?: unknown } | null | undefined): TeamMemoryScope {
  const host = getHost();
  scopeTeamMemoryToPeople();
  const owner = bot ? host.effectiveBotOwner(bot) : "";
  return teamMemoryScope({ personScoped: teamMemoryPersonScoped(), owner, section: () => host.teamStorageForBot(bot), person: () => teamMemoryPerson(owner) });
}
/** #4460: the team memory key of a section name for this owner. */
function teamMemoryKeyFor(sectionName: string | null | undefined, ownerPrincipalId?: string | null): string {
  scopeTeamMemoryToPeople();
  return teamMemoryScope({ personScoped: teamMemoryPersonScoped(), owner: ownerPrincipalId ?? "", section: () => ({ key: teamStorageKeyFor(sectionName, ownerPrincipalId), label: "" }) }).key;
}
function teamMemoryKeyForAuth(auth: RequestAuth, sectionName: string): string {
  const host = getHost();
  // #4460: an admin reads and manages the entries kept aside (no known author)
  if (teamMemoryPersonScoped() && sectionName === UNCLAIMED_MEMORY_KEY && teamMemoryUnclaimedReader(auth)) {
    scopeTeamMemoryToPeople();
    return UNCLAIMED_MEMORY_KEY;
  }
  const owner = auth.kind === "session" ? auth.session.principalId?.trim() || host.localPrincipalId() : host.localPrincipalId();
  return teamMemoryKeyFor(sectionName, owner);
}
/** #4460: a bot's team memory block, with where its entries come from. */
function teamMemoryPromptFor(bot: { section?: string; sectionId?: string; ownerUserId?: unknown } | null | undefined): string {
  const host = getHost();
  const scope = teamMemoryForBot(bot);
  return host.teamMemory.systemPrompt(scope.key, scope.label, scope.person);
}
/** #4460: the save_team_memory instruction, worded for this server's
 * mode (team-memory-scope.ts teamMemoryWording). */
function teamMemoryToolPrompt(): string {
  return teamMemoryWording(teamMemoryPersonScoped()).prompt;
}

  return {
    sectionMigrationOwner,
    sectionOwnerEvidence,
    orgSectionNames,
    teamStorageKeyFor,
    teamStorageKeyForAuth,
    teamMemoryPersonScoped,
    teamMemoryUnclaimedReader,
    scopeTeamMemoryToPeople,
    teamMemoryKeyFor,
    teamMemoryKeyForAuth,
    teamMemoryPromptFor,
    teamMemoryToolPrompt,
  };
}
