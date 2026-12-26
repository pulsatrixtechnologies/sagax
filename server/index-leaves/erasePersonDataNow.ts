// @ts-nocheck
/** erasePersonDataNow (#1388). Pure move from server/index.ts. */
import { rmSync } from "node:fs";
import { join, sep } from "node:path";
import { erasePersonPlaces } from "../people/account-erasure.ts";
import { PendingErasures } from "../people/account-erasure-pending.ts";
import { forgetCallerSendReceipts } from "../commands.ts";
import { isSurfaceBot } from "../temporary-agents.ts";
import { setImmediate as yieldLoop } from "node:timers/promises";
import { attachmentInUse } from "./attachmentSeenBy.ts";
export type Host = Record<string, any>;

export function createErasePersonDataNow(getHost: () => Host): any {
async function erasePersonDataNow(principalId: string): Promise<{ bots: number; threads: number }> {
  const host = getHost();
  const { ATTACHMENTS_DIR, TASK_WORKSPACES_DIR, dataEngine, store } = host;
  const person = principalId.trim().toLowerCase();
  let bots = 0;
  let threads = 0;
  // what the inventory needs (server/people/account-erasure.ts), read before
  // their bots, conversations and settings go
  const botIds = host.store.bots.map((bot) => bot.id);
  const ownedBotIds = new Set<string>(host.store.bots.filter((bot) => host.recordedBotOwner(bot) === person).map((bot) => bot.id));
  const deletedThreadIds = new Set<string>();
  // a stored file of their conversations that something else uses stays
  const usedElsewhere = (name: string) => attachmentInUse(host, name, { person, botIds: ownedBotIds });
  const browserProfileIds = host.personalBrowserProfileIds(person);
  // kept until the deletion is complete: a try after one that failed part of the way no longer finds them
  const pending = new PendingErasures(host.DATA_DIR);
  const isTheirs = (bot, task) => (ownedBotIds.has(bot.id) ? !task.ownerPrincipalId || task.ownerPrincipalId === person : task.ownerPrincipalId === person);
  const earlier = pending.remember(person, {
    ownedBotIds: [...ownedBotIds], botIds, browserProfileIds,
    threadIds: host.store.bots.flatMap((bot) => host.store.tasks(bot.id).filter((task) => isTheirs(bot, task)).map((task) => task.threadId)),
  });
  // a bot that could not be deleted: the answer says so and it is tried again
  let botsLeft = 0;
  const ownedThreads: Array<{ botId: string; threadId: string; attachments: string[]; confidential: boolean }> = [];
  const confidentialThreads: Array<{ botId: string; threadId: string }> = [];
  const deletedEngines: Array<{ threadId: string; keys: string[] }> = [];
  const ordinaryThreads: Array<{ botId: string; threadId: string; attachments: string[] }> = [];
  // lot S1: what the decision log kept of their surface bot's conversations
  // goes down to its metadata, their own rows only (an administrator's answer
  // stays whole); its usage rows stay, as every bot's (they hold no text)
  const surfaceBots = host.store.bots.filter((bot) => isSurfaceBot(bot) && host.recordedBotOwner(bot) === person);
  for (const bot of surfaceBots) for (const task of host.store.tasks(bot.id)) await host.scrubSurfaceThreadDecisions(task.threadId, person);
  // and the durable receipts of their new conversations (person, bot, sendId)
  host.forgetNewThreadReceipts((key: string) => key.startsWith(`${person}|`));
  forgetCallerSendReceipts(person, new Set(host.store.bots.filter((bot) => host.recordedBotOwner(bot) === person).map((bot) => bot.id)));
  for (const bot of host.store.bots.slice()) { // a copy: deleting changes the list
    if (host.recordedBotOwner(bot) === person) {
      // their own conversations of it (and the ones nobody else owns): what
      // another person opened on their bot goes with the bot as it always has
      const theirs = host.store.tasks(bot.id).filter((task) => !task.ownerPrincipalId || task.ownerPrincipalId === person).map((task) => ({
        botId: bot.id, threadId: task.threadId, confidential: host.store.isConfidentialThread(task.threadId) === true,
        attachments: host.confidentialThreadAttachments(bot.id, task.threadId), engineKeys: host.threadEngineKeys(bot.id, task.threadId),
      }));
      if ((await host.deleteBotWithLifecycle(bot.id)).status === 200) {
        bots++;
        for (const thread of theirs) {
          ownedThreads.push(thread);
          deletedThreadIds.add(thread.threadId);
          deletedEngines.push({ threadId: thread.threadId, keys: thread.engineKeys });
        }
      } else botsLeft++;
      continue;
    }
    for (const task of host.store.tasks(bot.id)) {
      if (task.ownerPrincipalId !== person) continue;
      // #5949: the event loop runs between two of their conversations, never
      // one stop for all of them (each one is a transaction and a bots.json save)
      await yieldLoop();
      // Loi 25 (2026-10-17): a confidential thread leaves nothing behind,
      // as when its owner deletes it (its folder, files and Data)
      const confidential = host.store.isConfidentialThread(task.threadId);
      // the stored files its messages point at, read before they go
      const files = host.confidentialThreadAttachments(bot.id, task.threadId);
      const engineKeys = host.threadEngineKeys(bot.id, task.threadId);
      // the files sent with its lines (send_prompt, the member API), in the bot's inbox
      const staged = host.stagedFilesOfThread(bot.id, task.threadId);
      if (!host.store.deleteTask(bot.id, task.threadId)) continue;
      threads++;
      deletedThreadIds.add(task.threadId);
      // the engine's own record of every conversation of theirs, ordinary ones included
      deletedEngines.push({ threadId: task.threadId, keys: engineKeys });
      host.removeBotStagedFiles(bot.id, staged);
      if (confidential) {
        host.wipeConfidentialThread(bot.id, task.threadId, files.filter((name) => !usedElsewhere(name)), []);
        confidentialThreads.push({ botId: bot.id, threadId: task.threadId });
      } else {
        ordinaryThreads.push({ botId: bot.id, threadId: task.threadId, attachments: files });
      }
    }
  }
  // their conversations' engine transcripts, in one pass
  host.purgeDeletedThreadEngines(deletedEngines, "person erased");
  // the conversations of their own bots went with the bots; their files stayed
  for (const thread of ownedThreads.filter((row) => row.confidential)) host.wipeConfidentialThread(thread.botId, thread.threadId, thread.attachments.filter((name) => !usedElsewhere(name)), []);
  // Loi 25 (2026-10-17, follow-up of #696): their ordinary threads' files
  // too (each thread's own folder, its tool results, the stored files no
  // thread that stays points at), never a folder another thread works in
  // (person-thread-erase.ts)
  const fileThreads = [...ordinaryThreads, ...ownedThreads.filter((row) => !row.confidential)];
  if (fileThreads.length) {
    for (const name of fileThreads.flatMap((thread) => thread.attachments)) host.attachmentThreads.delete(name);
    const plan = host.planPersonThreadErasure({
      threads: fileThreads, tasksRoot: TASK_WORKSPACES_DIR, attachmentsDir: ATTACHMENTS_DIR, toolResultsDir: host.TOOL_RESULTS_DIR,
      keptFolders: host.store.bots.flatMap((bot) => [bot.cwd, ...store.tasks(bot.id).map((task) => task.cwd)]).filter((cwd): cwd is string => typeof cwd === "string" && cwd.length > 0),
      referencedElsewhere: usedElsewhere
    });
    // the task folders of their own bots are project files: deleting a bot keeps them
    plan.folders = plan.folders.filter((folder) => ![...ownedBotIds].some((botId) => folder === join(TASK_WORKSPACES_DIR, botId) || folder.startsWith(join(TASK_WORKSPACES_DIR, botId) + sep)));
    host.erasePersonThreadFiles(plan, ATTACHMENTS_DIR);
    for (const { threadId } of fileThreads) host.memoryUpkeep.dropThread(threadId);
  }
  // the work folders of their conversations on other people's bots
  for (const thread of ordinaryThreads) rmSync(join(host.DATA_DIR, "parallel-worktrees", thread.botId, thread.threadId), { recursive: true, force: true });
  // their words in the teammate work those conversations took part in
  for (const { threadId } of [...ordinaryThreads, ...ownedThreads]) host.forgetConfidentialCoordination(threadId);
  // Loi 25 (2026-10-17, re-review of #689): their own Data on every other
  // bot and their confidential threads' Data (data/erase.ts), awaited, so
  // the answer means it is gone
  await host.erasePersonData({
    principalId: person, botIds: host.store.bots.map((bot) => bot.id), confidentialThreads, engine: dataEngine, sheets: host.dataSheets
  });
  // their tailnet is left while their server environment still runs
  await Promise.resolve(host.personStores().leaveTailnet(person)).catch(() => console.warn("account deletion: the tailnet was not left"));
  await host.userSandbox?.removeNow(principalId).catch((error: unknown) => console.warn(`account deletion: server environment not removed: ${String(error)}`));
  host.userPreferenceStore.remove(principalId);
  host.moderationStore.forgetPerson(principalId);
  try { host.credentialVault.drop(person); } catch (error) { console.warn(`account deletion: credential vault not removed: ${String(error)}`); }
  // their content keys: whatever is still sealed under them never opens again
  // (the inventory below removes the files themselves)
  try { host.eraseContentOwner(person); } catch (error) { console.warn(`account deletion: content keys not destroyed: ${error instanceof Error ? error.message : "unknown"}`); }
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
  for (const session of host.sessions.list()) if (session.principalId === principalId) host.sessions.revoke(session.id);
  // everything else the server keeps of them, last: their sessions are gone,
  // so nothing writes it again behind the deletion
  // with what an earlier try read and removed since: a bot or a conversation that is still there is not theirs any more,
  // or is found again above
  const botsNow = new Set<string>(host.store.bots.map((bot) => bot.id));
  const threadsNow = new Set<string>(host.store.bots.flatMap((bot) => host.store.tasks(bot.id).map((task) => task.threadId)));
  const failed = await erasePersonPlaces(
    {
      id: person,
      ownedBotIds: new Set([...ownedBotIds, ...earlier.ownedBotIds.filter((id) => !botsNow.has(id))]),
      botIds: [...new Set([...botIds, ...earlier.botIds])],
      threadIds: new Set([...deletedThreadIds, ...earlier.threadIds.filter((id) => !threadsNow.has(id))]),
      browserProfileIds: [...new Set([...browserProfileIds, ...earlier.browserProfileIds])],
      toolServers: host.personToolServers(),
    },
    host.personStores(),
  );
  host.principals.eraseMergedInto(person);
  host.principals.erase(person);
  if (botsLeft || failed.length) {
    throw new Error(`account deletion is not complete (${botsLeft} bot(s) kept, not erased: ${failed.join(", ") || "none"}); it is tried again`);
  }
  pending.done(person);
  return { bots, threads };

}
  return erasePersonDataNow;
}
