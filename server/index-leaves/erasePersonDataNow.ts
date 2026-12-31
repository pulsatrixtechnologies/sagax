// @ts-nocheck
/** erasePersonDataNow (#1388). Pure move from server/index.ts. */
import { erasePersonPlaces } from "../people/account-erasure.ts";
import { PendingErasures, type ErasureThread } from "../people/account-erasure-pending.ts";
import { erasureStops } from "../people/account-erasure-stops.ts";
import { forgetCallerSendReceipts } from "../commands.ts";
import { isSurfaceBot } from "../temporary-agents.ts";
import { setImmediate as yieldLoop } from "node:timers/promises";
import { erasePersonThreads } from "./erasePersonThreads.ts";
import { readKeysBeforeErase } from "../encryption/content-at-rest.ts";
import { contentKeysOf } from "../messages/message-db.ts";
export type Host = Record<string, any>;

/** People whose deletion is tried again, whole, once their content keys are gone (finishKeyErasures, personStores.ts):
 * something else of it is not complete either. */
export const keysWaiting = new Set<string>();

export function createErasePersonDataNow(getHost: () => Host): any {
async function erasePersonDataNow(principalId: string): Promise<{ bots: number; threads: number; keysWaiting?: true }> {
  const host = getHost();
  const person = principalId.trim().toLowerCase();
  let bots = 0;
  let threads = 0;
  // test seam only: a step where this deletion is told to stop (server/people/account-erasure-stops.ts)
  const step = erasureStops(host.DATA_DIR, person);
  // what the inventory needs (server/people/account-erasure.ts), read before
  // their bots, conversations and settings go
  const botIds = host.store.bots.map((bot) => bot.id);
  const ownedBotIds = new Set<string>(host.store.bots.filter((bot) => host.recordedBotOwner(bot) === person).map((bot) => bot.id));
  const browserProfileIds = host.personalBrowserProfileIds(person);
  // their own conversations of their bots (and the ones nobody else owns): what another person opened on their bot
  // goes with the bot as it always has; and their conversations on other people's bots
  const isTheirs = (bot, task) => (ownedBotIds.has(bot.id) ? !task.ownerPrincipalId || task.ownerPrincipalId === person : task.ownerPrincipalId === person);
  // each with what its removal needs, read before it goes: the stored files its messages point at, the keys of its
  // engine files, the files sent with its lines (send_prompt, the member API)
  const found: ErasureThread[] = [];
  for (const bot of host.store.bots) {
    for (const task of host.store.tasks(bot.id)) {
      if (!isTheirs(bot, task)) continue;
      // #5949: the event loop runs between two of their conversations, never one stop for all of them
      await yieldLoop();
      found.push({
        botId: bot.id, threadId: task.threadId, own: ownedBotIds.has(bot.id), confidential: host.store.isConfidentialThread(task.threadId) === true,
        attachments: host.confidentialThreadAttachments(bot.id, task.threadId), engineKeys: host.threadEngineKeys(bot.id, task.threadId),
        staged: ownedBotIds.has(bot.id) ? [] : host.stagedFilesOfThread(bot.id, task.threadId),
      });
    }
  }
  // kept until the deletion is complete: a try after one that stopped part of the way no longer finds them, and a
  // start goes on with a deletion a stop of the server cut
  const pending = new PendingErasures(host.DATA_DIR);
  const kept = pending.remember(person, { ownedBotIds: [...ownedBotIds], botIds, browserProfileIds, threadIds: found.map((thread) => thread.threadId), threads: found },
    host.principals.byId(person)?.erasedAt !== undefined);
  step("kept");
  // a bot that could not be deleted: the answer says so and it is tried again
  let botsLeft = 0;
  const removedNow = new Set<string>();
  // lot S1: what the decision log kept of their surface bot's conversations
  // goes down to its metadata, their own rows only (an administrator's answer
  // stays whole); its usage rows stay, as every bot's (they hold no text)
  const surfaceBots = host.store.bots.filter((bot) => isSurfaceBot(bot) && host.recordedBotOwner(bot) === person);
  for (const bot of surfaceBots) for (const task of host.store.tasks(bot.id)) await host.scrubSurfaceThreadDecisions(task.threadId, person);
  // and the durable receipts of their new conversations (person, bot, sendId)
  host.forgetNewThreadReceipts((key: string) => key.startsWith(`${person}|`));
  forgetCallerSendReceipts(person, new Set(host.store.bots.filter((bot) => host.recordedBotOwner(bot) === person).map((bot) => bot.id)));
  step("receipts");
  for (const bot of host.store.bots.slice()) { // a copy: deleting changes the list
    if (host.recordedBotOwner(bot) === person) {
      const theirs = host.store.tasks(bot.id).filter((task) => isTheirs(bot, task)).map((task) => task.threadId);
      if ((await host.deleteBotWithLifecycle(bot.id)).status === 200) {
        bots++;
        for (const threadId of theirs) removedNow.add(threadId);
      } else botsLeft++;
      step("bot-deleted");
      continue;
    }
    for (const task of host.store.tasks(bot.id)) {
      if (task.ownerPrincipalId !== person) continue;
      // #5949: the event loop runs between two of their conversations, never
      // one stop for all of them (each one is a transaction and a bots.json save)
      await yieldLoop();
      if (!host.store.deleteTask(bot.id, task.threadId)) continue;
      threads++;
      removedNow.add(task.threadId);
      step("conversation-deleted");
    }
  }
  step("roster");
  // what is left of their conversations once they are out of the roster, this try's and the ones an earlier try
  // removed: a bot or a conversation that is still there is not theirs any more, or is found again above
  const botsNow = new Set<string>(host.store.bots.map((bot) => bot.id));
  const threadsNow = new Set<string>(host.store.bots.flatMap((bot) => host.store.tasks(bot.id).map((task) => task.threadId)));
  const everOwned = new Set<string>([...ownedBotIds, ...kept.ownedBotIds.filter((id) => !botsNow.has(id))]);
  const gone = kept.threads.filter((thread) => !threadsNow.has(thread.threadId));
  await erasePersonThreads(host, { person, gone, removedNow, ownedBotIds: everOwned, step });
  // their tailnet is left while their server environment still runs
  await Promise.resolve(host.personStores().leaveTailnet(person)).catch(() => console.warn("account deletion: the tailnet was not left"));
  await host.userSandbox?.removeNow(principalId).catch((error: unknown) => console.warn(`account deletion: server environment not removed: ${String(error)}`));
  step("environment");
  host.userPreferenceStore.remove(principalId);
  host.moderationStore.forgetPerson(principalId);
  try { host.credentialVault.drop(person); } catch (error) { console.warn(`account deletion: credential vault not removed: ${String(error)}`); }
  // their content keys: whatever is still sealed under them never opens again
  // (the inventory below removes the files themselves)
  // A key someone else's lines are still under waits for them to take another: destroyKeysSetAside finishes
  let keysLeft = false;
  let keysFailed = false;
  await readKeysBeforeErase(person).catch(() => undefined);
  try { keysLeft = host.eraseContentOwner(person)?.waiting > 0; } catch (error) { keysLeft = keysFailed = true; console.warn(`account deletion: content keys not destroyed: ${error instanceof Error ? error.message : "unknown"}`); }
  if (keysLeft) keysWaiting.add(person); else keysWaiting.delete(person);
  step("keys");
  host.presence.forget(principalId);
  host.viewerBotOverrideStore.remove(principalId);
  host.achievementStore.remove(principalId);
  host.pushDevices.removePerson(principalId);
  host.androidPushDevices.removePerson(principalId);
  host.pushActivities.removePerson(principalId);
  host.reachMeSettings.removePerson(principalId);
  host.botSettings.forgetPerson(principalId);
  // #2220: the record of what Perspicax's default installs posed for them
  host.defaultInstalls?.forget(principalId);
  step("settings");
  // Their Perspicax sign-in on this server: grants and routine delegation,
  // cached keys and photo, sessions and pairing codes (the back-channel
  // logout's effect), then their name, address and photo on the principal
  // (Loi 25; the record stays, emptied, see PrincipalRegistry.erase).
  const principal = host.principals.byId(person);
  if (principal?.subject) {
    const { iss, sub } = principal.subject;
    host.perspicaxDirectory?.forgetSubject(sub);
    host.perspicaxDirectory?.forgetAvatar(sub);
    host.perspicaxMcp?.forgetSubject(iss, sub);
    host.routineConsents?.endForSubject(iss, sub);
    host.idpSessions?.backchannelLogout({ iss, sub });
  }
  step("sign-in");
  for (const session of host.sessions.list()) if (session.principalId === principalId) host.sessions.revoke(session.id);
  // everything else the server keeps of them, last: their sessions are gone,
  // so nothing writes it again behind the deletion
  step("sessions");
  const failed = await erasePersonPlaces(
    {
      id: person,
      ownedBotIds: everOwned,
      botIds: [...new Set([...botIds, ...kept.botIds])],
      threadIds: new Set([...gone.map((thread) => thread.threadId), ...kept.threadIds.filter((id) => !threadsNow.has(id))]),
      browserProfileIds: [...new Set([...browserProfileIds, ...kept.browserProfileIds])],
      toolServers: host.personToolServers(),
    },
    host.personStores(),
    undefined,
    step,
  );
  step("places");
  host.principals.eraseMergedInto(person);
  host.principals.erase(person);
  step("erased");
  const keysAside = contentKeysOf(person, true);
  // a pass may have finished them since
  if (keysLeft && !keysAside && !keysFailed) { keysLeft = false; keysWaiting.delete(person); }
  if (keysLeft && keysAside && !botsLeft && !failed.length) {
    // everything else is gone: from here on only the keys set aside are left, whatever they make if they come back.
    // The answer is done, and says so: asked again, a deletion would only take what they made since
    pending.onlyKeysLeft(person);
    keysWaiting.delete(person);
    host.reportBackgroundError(new Error("account deletion: only content keys are left to destroy (content-keys); it is tried again"));
    return { bots, threads, keysWaiting: true };
  }
  if (keysLeft) failed.push("content-keys");
  if (botsLeft || failed.length) {
    throw new Error(`account deletion is not complete (${botsLeft} bot(s) kept, not erased: ${failed.join(", ") || "none"}); it is tried again`);
  }
  pending.done(person);
  return { bots, threads };

}
  return erasePersonDataNow;
}
