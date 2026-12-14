// The memory upkeep and the lot 4 deps of the single Memory, wired to the
// host: what a capture writes (the bot's notes and the person's records),
// and the finished phone calls' commitments (the telephony route records
// them, the next capture reads them once). Moved out of server/index.ts so
// that file keeps its size pin.
import { createMemoryUpkeep } from "../memory/memory-upkeep.ts";
import { roomMemoryCaptureEnabled } from "../config.ts";
import { captureRoomTurnFor } from "./captureTurnFor.ts";
import { createFinishedCallPromises, type FinishedCallHost } from "./finishedCallPromises.ts";

export type Host = Record<string, any>;

/** Whether a room may feed this bot's memory capture (Learn from group
 * chats): the switch is on, the bot is still a member with upkeep on, and
 * everyone who can see the bot can see the room (roomFeedsBot) — the bot's
 * memory reaches every chat it has, so a room fewer people can see never
 * feeds it. Bot-to-bot channels have no person writing in them. */
function roomCaptureAllowed(host: Host, room: any, bot: any): boolean {
  if (!bot || !roomMemoryCaptureEnabled(host.cfg) || room.dm) return false;
  return room.memberIds.includes(bot.id) && host.upkeepEnabled(bot) && host.roomFeedsBot(room, bot);
}

/** The lot 4 deps of the memory upkeep: the person's records a capture
 * fills, and the finished phone calls' commitments (remember reads them in
 * the telephony route, callPromises feeds a capture). */
function lotFourDeps(host: Host) {
  const promises = createFinishedCallPromises({
    localPrincipal: () => host.localPrincipalId(),
    bot: (id: string) => host.store.bot(id),
    confidential: (threadId: string) => host.store.isConfidentialThread(threadId),
    owner: (bot: any) => host.effectiveBotOwner(bot),
    conversation: (bot: any, person: string | undefined) => host.conversationThreadFor(bot, person),
    displayName: (person: string) => host.personDisplayName(host.principals.byId(person)),
    profileName: () => host.cfg.profile?.name?.trim(),
    day: (at: number) => host.memoryDate(new Date(at)),
    now: () => Date.now(),
  } as FinishedCallHost);
  return {
    records: (botId: string) => {
      const bot = host.store.bot(botId);
      return bot && host.personRecordsForBot ? host.personRecordsForBot(bot) : null;
    },
    callPromises: (batches: readonly any[]) => promises(batches),
  };
}

/** Memory upkeep (server/memory/memory-upkeep.ts): background capture, About
 * me suggestions and the nightly tidy-up, for bots with the switch on. */
export function createMemoryUpkeepWiring(getHost: () => Host): any {
  const host = getHost();
  const lotFour = lotFourDeps(host);
  return createMemoryUpkeep({
    bots: () => host.store.bots,
    bot: (id: string) => host.store.bot(id) ?? undefined,
    engine: (botId: string) => host.sideJobs.text("memory", botId),
    busy: (botId: string) => host.botHasActiveTurn(botId),
    // #3424: what a bot learns lands in its own person's About me, never the
    // operator's for a member's bot
    addToAboutMe: (from: { botId: string; botName: string }, texts: readonly string[]) => {
      const bot = host.store.bot(from.botId);
      const owner = bot ? host.personAboutMe.ofBot(host.effectiveBotOwner(bot)) : null;
      return owner ? host.personAboutMe.learn(owner, from, texts, host.memoryDate()) : 0;
    },
    sourceLabel: (botId: string, threadId: string) => host.memorySourceLabel({ room: host.store.groupByThread(threadId), task: host.store.taskByThread(botId, threadId), threadId }),
    // A confidential thread is never captured, even a turn queued before it became one.
    capturable: (threadId: string) => !host.store.isConfidentialThread(threadId),
    // A room turn is asked again when its batch is captured: the switch, the
    // room's members or who can see the bot may have changed since.
    mayCapture: (botId: string, threadId: string) => {
      const room = host.store.groupByThread(threadId);
      return !room || roomCaptureAllowed(host, room, host.store.bot(botId));
    },
    // Turns still waiting at the last shutdown, read back from the transcript.
    // The checks that need only stored state run again; the in-memory ones
    // (internal, unattended) already passed before the turn was queued.
    restoreTurn: (botId: string, threadId: string, turnId: string) => {
      if (host.routines?.runForThread(threadId)) return null;
      if (host.store.isConfidentialThread(threadId)) return null;
      const room = host.store.groupByThread(threadId);
      if (room) return roomCaptureAllowed(host, room, host.store.bot(botId)) ? captureRoomTurnFor(host.store.activePath(threadId), botId, turnId) : null;
      if (host.store.botByThread(threadId)?.id !== botId) return null;
      return host.captureTurnFor(threadId, turnId);
    },
    // The person's records a capture fills (lot 4): the bot's own person's,
    // the same store its turns read (server/person-memory/).
    records: lotFour.records,
    // A finished phone call's commitments become promises in the records.
    // The call has no conversation of its own, so the next capture of the
    // bot's own person's conversation reads them, once.
    callPromises: lotFour.callPromises,
    quietMs: () => host.captureQuietMs(host.cfg),
    tidyHour: () => host.tidyHour(host.cfg),
    log: (line: string) => console.log(line)
  });
}

export { lotFourDeps };