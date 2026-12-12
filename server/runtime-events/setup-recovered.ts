// A setup failure (an engine signed out or out of credits) marks its conversation "dead" (runtime-lifecycle.ts). The
// store's fold (Store.activityOf) keeps the bot available while another open conversation of it is not dead, but the
// mark itself stayed until that same conversation ran again: once the conversation that answered was closed, the bot
// read "unavailable, needs setup" again, even after its default moved to an engine that answers (upstream #8423).
// A later turn of the bot that its engine answered shows that engine's setup works now, so the mark goes with it, for
// the same person's conversations marked before that turn started whose turns go to that engine: the ones last sent
// to it, and the ones that follow the bot's default once that default is the engine that answered. Never for:
// - a conversation set to another engine of its own: that engine may still be signed out;
// - another person's conversation: the turn that answered ran on someone else's sign-in;
// - a turn saved steps answered with no engine call (saved-steps/dispatch.ts): it proves nothing about the engine;
// - a turn the person stopped;
// - a mark made after the answering turn started: that turn began before the sign-in lapsed.
import type { Store } from "../store.ts";

type RecoveryStore = Pick<Store, "bot" | "setTaskActivity">;
type Task = { lastInstanceId?: string; modelSelection?: { instanceId: string }; ownerPrincipalId?: string };
/** `isEngine`: whether an id names an engine of this server. A conversation carried in from elsewhere holds a marker
 * in `lastInstanceId` (markTaskContextExternallyUpdated.ts), not an engine. */
type Turn = { replayed: boolean; stopped: boolean; isEngine: (instanceId: string) => boolean };

export function createSetupRecovery(store: RecoveryStore, now: () => number = Date.now) {
  /** When each conversation was marked dead, by bot and thread. Marks do not outlive the server (store.ts resets them). */
  const markedAt = new Map<string, number>();
  const key = (botId: string, threadId: string) => `${botId}\u0000${threadId}`;
  return {
    /** A setup failure marked this conversation dead. */
    failed(botId: string, threadId: string): void {
      markedAt.set(key(botId, threadId), now());
    },
    /** A turn of the bot completed successfully in this conversation. Call it before the turn's task settles: the
     * settle drops `turnStartedAt`. */
    succeeded(botId: string, threadId: string, turn: Turn): void {
      if (turn.replayed || turn.stopped) return;
      const bot = store.bot(botId);
      const done = bot?.tasks?.find((task) => task.threadId === threadId);
      const startedAt = done?.turnStartedAt;
      if (!bot || !done || startedAt === undefined) return;
      // The engine the conversation's next turn goes to: the bot's default may have moved off the one that failed.
      const nextEngineOf = (task: Task) => (task.modelSelection ?? bot.modelSelection).instanceId;
      // The engine a turn was last sent to (a stand-in after a failover included), else the one the conversation is set to.
      const engineOf = (task: Task) => task.lastInstanceId && turn.isEngine(task.lastInstanceId) ? task.lastInstanceId : nextEngineOf(task);
      const engine = engineOf(done);
      for (const task of bot.tasks ?? []) {
        if (task.activity !== "dead" || (task.ownerPrincipalId ?? "") !== (done.ownerPrincipalId ?? "")) continue;
        if (engineOf(task) !== engine && nextEngineOf(task) !== engine) continue;
        if ((markedAt.get(key(botId, task.threadId)) ?? 0) >= startedAt) continue;
        markedAt.delete(key(botId, task.threadId));
        store.setTaskActivity(botId, task.threadId, "idle");
      }
    },
  };
}

export type SetupRecovery = ReturnType<typeof createSetupRecovery>;

const recoveries = new WeakMap<RecoveryStore, SetupRecovery>();

/** The one recovery of a store: the runtime's setup failure and its turn completion reach the same marks through it. */
export function setupRecoveryOf(store: RecoveryStore): SetupRecovery {
  let recovery = recoveries.get(store);
  if (!recovery) recoveries.set(store, recovery = createSetupRecovery(store));
  return recovery;
}
