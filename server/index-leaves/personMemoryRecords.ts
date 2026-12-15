/** A person's Memory in records (server/person-memory/), wired to the host:
 * who a request's person is, where their folder is, what today's stores
 * hold for them (About me, what their bots saved, their organization's
 * notes, their groups' memory, their Library) and their own bots' notes.
 * Everything here is read for one person, the one behind the request. */
import { speakerPrincipal } from "../engines/engine-access.ts";
import { consoleItems, consolePerson, consoleWriter, type ConsoleAccess } from "../person-memory/console-items.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { readGroupMemory, groupMemorySupported } from "../memory/group-memory.ts";
import { resolveMemoryPath } from "../memory/memory-store.ts";
import { parseTopicHeader } from "../memory/memory-topics.ts";
import { type PersonEntryInput, aboutMeItems, companyItems, groupItems, libraryItems, personEntryItems } from "../person-memory/legacy-items.ts";
import { createPersonMemoryHub, memoryOwnerOf, type BotNoteFile, type MemoryOwner } from "../person-memory/memory-hub.ts";
import { registerTurnRecords } from "../person-memory/turn-records.ts";
import { ownRooms, personLibraryGroups, type PersonLibraryBot, type PersonLibraryRoom } from "../routes/person-library.ts";
import { createPersonMemoryRoutes } from "../routes/person-memory.ts";
import type { ThreadFile } from "../threads/thread-files.ts";
import { threadOwner } from "../threads/thread-privacy.ts";
export type Host = Record<string, any>;

const key = (id: unknown) => (typeof id === "string" ? id.trim().toLowerCase() : "");

/** The person's own bots: the ones they own, never one shared with them. */
function ownBots(host: Host, owner: MemoryOwner): PersonLibraryBot[] {
  const person = key(owner.person ?? host.localPrincipalId());
  return host.store.bots.filter((bot: PersonLibraryBot & { hidden?: boolean; temporary?: boolean }) => !bot.hidden && !bot.temporary && key(host.effectiveBotOwner(bot)) === person);
}

function noteText(host: Host, botId: string, path: string): string {
  try { return host.readMemoryDoc(botId, path).text; } catch { return ""; }
}

function botNotes(host: Host, owner: MemoryOwner): BotNoteFile[] {
  const out: BotNoteFile[] = [];
  for (const bot of ownBots(host, owner)) {
    let overview;
    try { overview = host.memoryOverview(bot.id); } catch { continue; }
    if (overview.index.bytes > 0) out.push({ botId: bot.id, botName: bot.name, path: "MEMORY.md", title: bot.name, bytes: overview.index.bytes, updatedAt: 0 });
    for (const file of [...overview.topics, ...overview.logs]) {
      const title = parseTopicHeader(noteText(host, bot.id, file.path).slice(0, 2_048)).title ?? file.name.replace(/\.md$/i, "");
      out.push({ botId: bot.id, botName: bot.name, path: file.path, title, bytes: file.bytes, updatedAt: file.modifiedAt });
    }
  }
  return out;
}

export function wirePersonMemoryRecords(getHost: () => Host, libraryFiles: (threadId: string, auth: RequestAuth) => Promise<ThreadFile[]>, access?: ConsoleAccess) {
  const mirror = access && consoleWriter(access);
  const consoleOwner = (owner: MemoryOwner, auth: RequestAuth) =>
    consolePerson(access, auth, { person: owner.person ?? key(getHost().localPrincipalId()) });
  const today = () => getHost().memoryDate();
  const dayOf = (ms: number) => getHost().memoryDate(new Date(ms));
  const hub = createPersonMemoryHub({
    dataDir: getHost().DATA_DIR,
    ownerOf: (auth) => {
      const host = getHost();
      if (host.IDENTITY.kind === "perspicax" && auth.kind === "session" && !auth.session.principalId?.trim()) return null;
      return memoryOwnerOf(auth, { operator: host.viewerIsOperator, principal: host.sessionPrincipal });
    },
    // an organization server seals a person's files under that person's key
    sealScope: (owner) => {
      const host = getHost();
      return { owner: host.IDENTITY.kind === "perspicax" ? owner.person ?? host.localPrincipalId() : host.WORKSPACE_OWNER };
    },
    notes: (owner) => botNotes(getHost(), owner),
    noteText: (owner, botId, path) => (ownBots(getHost(), owner).some((bot) => bot.id === botId) ? noteText(getHost(), botId, path) : ""),
    noteFile: (owner, botId, path) => {
      if (!ownBots(getHost(), owner).some((bot) => bot.id === botId)) throw new Error("no such note");
      return resolveMemoryPath(botId, path);
    },
    otherSources: (owner, auth) => consoleOwner(owner, auth) ? ["console"] : [],
    changed: (memory, auth, paths) => {
      const who = consoleOwner(memory.owner, auth);
      if (who) mirror?.(who, memory.records, paths);
    },
    legacy: (owner, auth) => {
      const host = getHost();
      const principal = owner.person ?? host.localPrincipalId();
      const viewerId = host.groupReaderId(auth);
      const who = consoleOwner(owner, auth);
      return {
        ...(who && access ? { console: () => consoleItems(access.client, who, today()) } : {}),
        "about-me": () => {
          const about = owner.person === null ? { person: null } : host.personAboutMe.ofBot(owner.person);
          const title = (owner.person === null ? host.cfg.profile?.name?.trim() : host.personDisplayName(host.principals.byId(owner.person))) || "Me";
          return about ? aboutMeItems({ title, text: host.personAboutMe.read(about), learned: host.personAboutMe.learned(about), today: today() }) : [];
        },
        "person-entries": () => {
          // a server several people use keeps each person's entries under their own key
          const entries: PersonEntryInput[] = host.teamMemoryPersonScoped()
            ? host.teamMemory.list(host.teamMemoryKeyFor("", principal))
            : owner.person === null ? ["", ...host.store.sections].flatMap((section) => host.teamMemory.list(section)) : [];
          return personEntryItems({ entries: entries.filter((entry) => !host.store.isConfidentialThread(entry.source.threadId)), dayOf, today: today() });
        },
        company: () => companyItems({
          title: "My organization",
          bots: ownBots(host, owner).map((bot) => ({ id: bot.id, text: host.readMemoryDoc(bot.id, "memory/company.md").text })).filter((bot) => bot.text.trim()),
          today: today(),
        }),
        groups: () => {
          const shared = host.teamMemoryPersonScoped();
          const mine: PersonLibraryRoom[] = host.store.groups.filter((group: PersonLibraryRoom) => groupMemorySupported(group) && !group.archivedAt
            && (shared || owner.person !== null ? (group.humanIds ?? []).map(key).includes(key(principal)) && Boolean(viewerId) && host.groupVisible(group, viewerId) : true));
          return groupItems({ groups: mine.map((group) => ({ id: group.id, name: group.name, text: readGroupMemory(group.id) })).filter((group) => group.text.trim()), today: today() });
        },
        library: async () => {
          if (!viewerId) return [];
          const rooms = ownRooms(personLibraryGroups(host.store.groups, host.store.bots, host.localPrincipalId()), viewerId, (group, viewer) => host.groupVisible(group, viewer));
          const files = [];
          for (const room of rooms) {
            const listed = room.ownBot ? [] : [room.threadId, ...host.store.groupTasks(room.id).map((task: { threadId: string }) => task.threadId)];
            for (const threadId of [...new Set([room.threadId, ...(room.threadIds ?? []), ...listed])].filter(Boolean)) {
              if (host.store.isConfidentialThread(threadId)) continue;
              for (const file of await libraryFiles(threadId, auth)) files.push({ threadId, id: file.id, name: file.name, at: file.at, holder: room.name });
            }
          }
          return libraryItems({ files, dayOf, today: today() });
        },
      };
    },
  });
  getHost().ROUTES.push(createPersonMemoryRoutes(hub));
  // The records a turn of this bot opens: its own person's, and only in a
  // turn that is that person's. A room's thread opens them and shows only
  // the facts marked for that room (server/person-memory/record-audience.ts).
  // Anywhere else, two turns open nothing:
  // - on a server several people use, a direct conversation that belongs to
  //   someone other than the bot's own person (server/threads/thread-privacy.ts);
  // - a turn another bot asked for, unless that bot is the same person's own
  //   and, where several people sign in, does not speak for someone else. A
  //   colleague's bot gets nothing of these records through this bot's answer.
  const recordsForBot = (bot: { id?: string; ownerUserId?: unknown }, threadId?: string) => {
    const host = getHost();
    const ownerId = key(host.effectiveBotOwner(bot));
    if (threadId && bot.id && !host.store.groupByThread(threadId)) {
      const several = host.IDENTITY.kind === "perspicax";
      if (several && threadOwner(host.store.taskByThread(bot.id, threadId), ownerId) !== ownerId) return null;
      const speaker = host.turnSpeakers.get(threadId);
      if (speaker?.origin === "peer") {
        const asking = speaker.fromBotId ? host.store.bot(speaker.fromBotId) : null;
        if (!asking || key(host.effectiveBotOwner(asking)) !== ownerId) return null;
        if (several && key(speaker.principalId) && key(speaker.principalId) !== ownerId) return null;
      }
    }
    const local = key(host.localPrincipalId());
    const owner: MemoryOwner = !ownerId || ownerId === local ? { person: null } : { person: ownerId };
    return hub.ofOwner(owner)?.records ?? null;
  };
  // Whose turn it is, for the chips under the answer (isViewersOwnRecord):
  // the records' own person's, unless a room's turn on a server several
  // people use is spoken by another member.
  const ownersTurn = (bot: { id?: string; ownerUserId?: unknown }, threadId: string) => {
    const host = getHost();
    if (host.IDENTITY.kind !== "perspicax" || !host.store.groupByThread(threadId)) return true;
    const speaker = host.turnSpeakers.get(threadId);
    if (!speaker) return true;
    const owner = key(host.effectiveBotOwner(bot)) || key(host.localPrincipalId());
    const asking = speaker.origin === "peer" && speaker.fromBotId ? host.store.bot(speaker.fromBotId) : null;
    const who = key(speakerPrincipal(speaker, owner, asking ? key(host.effectiveBotOwner(asking)) : undefined));
    return !who || who === owner;
  };
  registerTurnRecords((botId, threadId) => {
    const bot = getHost().store.bot(botId);
    return bot ? recordsForBot(bot, threadId) : null;
  }, (botId, threadId) => {
    const bot = getHost().store.bot(botId);
    return bot ? ownersTurn(bot, threadId) : true;
  });
  return recordsForBot;
}
