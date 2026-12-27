// @ts-nocheck
/** What an account deletion removes of the person's conversations once they
 * left the roster: the engines' own record of them, a confidential one's
 * folder, files and Data, an ordinary one's folder, tool results and stored
 * files, the files staged for its sends and its teammate work.
 *
 * Driven by the records the deletion kept before anything went
 * (server/people/account-erasure-pending.ts), so a try after one that stopped
 * part of the way does every step again for the conversations an earlier try
 * removed from the roster. Each step only removes: doing it twice changes
 * nothing. */
import { rmSync } from "node:fs";
import { join, sep } from "node:path";
import type { ErasureThread } from "../people/account-erasure-pending.ts";
import type { ErasureStep } from "../people/account-erasure-stops.ts";
import { attachmentInUse } from "./attachmentSeenBy.ts";
export type Host = Record<string, any>;

const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;

export interface ErasedThreads {
  /** The person, lower case. */
  person: string;
  /** Their conversations that are no longer in the roster, this try's and earlier ones'. */
  gone: readonly ErasureThread[];
  /** The ones this try removed from the roster. */
  removedNow: ReadonlySet<string>;
  /** The bots they owned, at this try and at earlier ones. */
  ownedBotIds: ReadonlySet<string>;
  step: ErasureStep;
}

export async function erasePersonThreads(host: Host, { person, gone, removedNow, ownedBotIds, step }: ErasedThreads): Promise<void> {
  const { ATTACHMENTS_DIR, TASK_WORKSPACES_DIR, dataEngine, store } = host;
  // a stored file of their conversations that something else uses stays
  const usedElsewhere = (name: string) => attachmentInUse(host, name, { person, botIds: ownedBotIds });
  const onOthers = gone.filter((thread) => !thread.own);
  // the files sent with its lines (send_prompt, the member API), in the inbox of a bot that stays
  for (const thread of onOthers) if (store.bot(thread.botId)) host.removeBotStagedFiles(thread.botId, thread.staged);
  step("staged-files");
  // the engine's own record of every conversation of theirs, ordinary ones included, in one pass
  host.purgeDeletedThreadEngines(gone.map((thread) => ({ threadId: thread.threadId, keys: thread.engineKeys })), "person erased");
  step("engines");
  // Loi 25 (2026-10-17): a confidential thread leaves nothing behind, as when its owner deletes it (its folder,
  // files and Data); the ones of their own bots went with the bots, their files stayed
  for (const thread of gone.filter((row) => row.confidential)) {
    host.wipeConfidentialThread(thread.botId, thread.threadId, thread.attachments.filter((name) => !usedElsewhere(name)), []);
  }
  step("confidential");
  // Loi 25 (2026-10-17, follow-up of #696): their ordinary threads' files too (each thread's own folder, its tool
  // results, the stored files no thread that stays points at), never a folder another thread works in
  // (person-thread-erase.ts)
  const fileThreads = gone.filter((row) => !row.confidential);
  if (fileThreads.length) {
    for (const name of fileThreads.flatMap((thread) => thread.attachments)) host.attachmentThreads.delete(name);
    const plan = host.planPersonThreadErasure({
      threads: fileThreads, tasksRoot: TASK_WORKSPACES_DIR, attachmentsDir: ATTACHMENTS_DIR, toolResultsDir: host.TOOL_RESULTS_DIR,
      keptFolders: store.bots.flatMap((bot) => [bot.cwd, ...store.tasks(bot.id).map((task) => task.cwd)]).filter((cwd): cwd is string => typeof cwd === "string" && cwd.length > 0),
      referencedElsewhere: usedElsewhere
    });
    // the task folders of their own bots are project files: deleting a bot keeps them
    plan.folders = plan.folders.filter((folder) => ![...ownedBotIds].some((botId) => folder === join(TASK_WORKSPACES_DIR, botId) || folder.startsWith(join(TASK_WORKSPACES_DIR, botId) + sep)));
    host.erasePersonThreadFiles(plan, ATTACHMENTS_DIR);
    for (const { threadId } of fileThreads) host.memoryUpkeep.dropThread(threadId);
  }
  step("thread-files");
  // the work folders of their conversations on other people's bots: the ones this try removed from the roster, as
  // before (what becomes of such a folder is not settled, so no later try touches one)
  for (const thread of onOthers) {
    if (thread.confidential || !removedNow.has(thread.threadId) || !SAFE_ID.test(thread.botId) || !SAFE_ID.test(thread.threadId)) continue;
    rmSync(join(host.DATA_DIR, "parallel-worktrees", thread.botId, thread.threadId), { recursive: true, force: true });
  }
  step("work-folders");
  // their words in the teammate work those conversations took part in (a confidential one's went with it above)
  for (const thread of gone) if (thread.own || !thread.confidential) host.forgetConfidentialCoordination(thread.threadId);
  step("teammate-work");
  // Loi 25 (2026-10-17, re-review of #689): their own Data on every other bot and their confidential threads' Data
  // (data/erase.ts), awaited, so the answer means it is gone
  await host.erasePersonData({
    principalId: person, botIds: store.bots.map((bot) => bot.id),
    confidentialThreads: onOthers.filter((row) => row.confidential).map(({ botId, threadId }) => ({ botId, threadId })),
    engine: dataEngine, sheets: host.dataSheets
  });
  step("data");
}
