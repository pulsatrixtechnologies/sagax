// The memory upkeep, wired to the host: what a capture writes (the bot's
// notes and the person's records) and the finished phone calls'
// commitments. Moved out of server/index.ts so that file keeps its size
// pin. The upkeep's own deps live in server/memory/memory-upkeep.ts, built
// from the host bag; every name of that bag is read here.
import { createMemoryUpkeep, memoryUpkeepDeps, type UpkeepDeps } from "../memory/memory-upkeep.ts";
import { roomMemoryCaptureEnabled } from "../config.ts";
import { captureRoomTurnFor } from "./captureTurnFor.ts";
import { buildCaptureCallDeps, type CapturedCallHost } from "./memoryCaptureCallPromises.ts";
import { recordsForTurnBot } from "../person-memory/turn-records.ts";

export type Host = Record<string, any>;

/** Whether a room may feed this bot's memory capture (Learn from group
 * chats): the switch is on, the bot is still a member with upkeep on, and
 * everyone who can see the bot can see the room (roomFeedsBot) — the bot's
 * memory reaches every chat it has, so a room fewer people can see never
 * feeds it. Bot-to-bot channels have no person writing in them. */
export function roomCaptureAllowed<B extends { id: string }>(getHost: () => Host, room: { dm?: unknown; memberIds: readonly string[] }, bot: B | null | undefined): bot is B {
  const host = getHost();
  if (!bot || !roomMemoryCaptureEnabled(host.cfg) || room.dm) return false;
  return room.memberIds.includes(bot.id) && host.upkeepEnabled(bot) && host.roomFeedsBot(room, bot);
}

/** The lot 4 deps of the memory upkeep: the person's records a capture
 * fills, and the finished phone calls' commitments (remember reads them in
 * the telephony route, callPromises feeds a capture). The records are opened
 * per conversation through their own module (server/person-memory/
 * turn-records.ts), as a turn in that conversation opens them: a
 * conversation that is not the bot's own person's opens none. */
export function lotFourDeps(getHost: () => Host, records: NonNullable<UpkeepDeps["records"]> = recordsForTurnBot) {
  const calls = buildCaptureCallDeps(records, capturedCallHost(getHost));
  return { records: calls.records, remember: calls.remember, callPromises: calls.callPromises };
}

/** What the call factory reads of the host bag: every name a capture of a
 * call reads is read here, the one place the boot order guard
 * (server/boot-host-order.test.ts) lists. Each member reads the bag when it
 * is called, never when it is built. */
function capturedCallHost(getHost: () => Host): CapturedCallHost {
  return {
    localPrincipal: () => getHost().localPrincipalId(),
    bot: (id) => getHost().store.bot(id),
    confidential: (threadId) => getHost().store.isConfidentialThread(threadId),
    ownerPrincipal: (threadId) => {
      const host = getHost();
      const bot = host.store.botByThread(threadId);
      const task = bot ? host.store.taskByThread(bot.id, threadId) : undefined;
      const recorded = typeof task?.ownerPrincipalId === "string" ? task.ownerPrincipalId.trim() : "";
      return recorded || (bot ? String(host.effectiveBotOwner(bot) ?? "") : "");
    },
    displayName: (person) => getHost().personDisplayName(getHost().principals.byId(person)),
    profileName: () => getHost().cfg.profile?.name?.trim(),
    day: (at) => getHost().memoryDate(new Date(at)),
    now: () => Date.now(),
  };
}

/** Memory upkeep (server/memory/memory-upkeep.ts): background capture, About
 * me suggestions and the nightly tidy-up, for bots with the switch on. */
export function createMemoryUpkeepWiring(getHost: () => Host, lotFour: ReturnType<typeof lotFourDeps>): any {
  const upkeep = memoryUpkeepDeps(getHost, { records: lotFour.records, callPromises: lotFour.callPromises });
  // A room turn is asked again when its batch is captured: the switch, the
  // room's members or who can see the bot may have changed since.
  const mayCapture = (botId: string, threadId: string) => {
    const room = getHost().store.groupByThread(threadId);
    return !room || roomCaptureAllowed(getHost, room, getHost().store.bot(botId));
  };
  // Turns still waiting at the last shutdown, read back from the transcript.
  // The checks that need only stored state run again; the in-memory ones
  // (internal, unattended) already passed before the turn was queued.
  const restoreTurn = (botId: string, threadId: string, turnId: string) => {
    const host = getHost();
    if (host.routines?.runForThread(threadId)) return null;
    if (host.store.isConfidentialThread(threadId)) return null;
    const room = host.store.groupByThread(threadId);
    const member = host.store.bot(botId);
    if (room) return roomCaptureAllowed(getHost, room, member) ? captureRoomTurnFor(host.store.activePath(threadId), botId, turnId, String(host.effectiveBotOwner(member) ?? "")) : null;
    if (host.store.botByThread(threadId)?.id !== botId) return null;
    return host.captureTurnFor(threadId, turnId);
  };
  return createMemoryUpkeep({ ...(upkeep as UpkeepDeps), mayCapture, restoreTurn });
}