/**
 * The code check of the "Commentaires des artefacts" routine (#2018),
 * lighter [D-20261210-015]: the person's watched pages (tracked.ts forgets
 * the ones idle for 14 days) are read in one session (comments-batch.ts),
 * the newest comment of each page is kept, the session's cost is booked as
 * the routine's own usage, and the bot is woken only for threads sent to
 * Claude, as before.
 */
import type { ConnectorHostUsage } from "../connectors/hosts/types.ts";
import type { Routine } from "../routines/routines.ts";
import type { UsageRow } from "../usage/usage-ledger.ts";
import { readClaudeArtifactComments, type CommentReads, type ReadCommentsOptions } from "./comments-batch.ts";
import { claudeArtifactCommentsNote } from "./comments-routine.ts";
import type { ClaudeArtifactAccount } from "./runner.ts";
import { normalizeCommentThreads, threadWantsClaude, type ArtifactCommentThread } from "./service.ts";
import type { TrackedArtifactStore } from "./tracked.ts";

export type CommentsCheckVerdict = { wake: true; note: string; confined?: true } | { wake: false; reason: string };

/** The person's own account, as personClaudeArtifactCall resolves it. */
export type CommentsCheckAccount = (ClaudeArtifactAccount & { instanceId?: string }) | { unavailable: string };

export interface CommentsCheckDeps {
  tracked: Pick<TrackedArtifactStore, "watched" | "noteCommented">;
  account: (principalId: string) => CommentsCheckAccount;
  /** an organization server: the row names who paid */
  organization: boolean;
  botName: (botId: string) => string | undefined;
  /** the usage ledger (bookTurnUsage) */
  book: (row: Omit<UsageRow, "at" | "costSource">) => void;
  threadId: () => string;
  read?: (options: ReadCommentsOptions) => Promise<CommentReads>;
}

/** The newest comment or reply time of a page's threads. */
export function newestCommentAt(threads: ArtifactCommentThread[]): string | undefined {
  let newest: number | undefined;
  for (const thread of threads) {
    for (const at of [thread.createdAt, ...thread.replies.map((reply) => reply.createdAt)]) {
      const time = at ? Date.parse(at) : Number.NaN;
      if (!Number.isNaN(time) && (newest === undefined || time > newest)) newest = time;
    }
  }
  return newest === undefined ? undefined : new Date(newest).toISOString();
}

/** The session's usage as a row of the routine (the kind its woken turns use). */
export function claudeArtifactCommentsUsageRow(input: {
  routine: Pick<Routine, "id" | "name" | "botId" | "runAs">;
  principalId: string;
  usage: ConnectorHostUsage;
  instanceId?: string;
  botName?: string;
  threadId: string;
  organization: boolean;
}): Omit<UsageRow, "at" | "costSource"> {
  const { routine, usage } = input;
  return {
    botId: routine.botId,
    botName: input.botName ?? routine.botId,
    threadId: input.threadId,
    instanceId: input.instanceId ?? "claude",
    driverKind: "claudeAgent",
    model: usage.model,
    input: usage.input,
    output: usage.output,
    ...(usage.cachedInput ? { cachedInput: usage.cachedInput } : {}),
    costUsd: usage.costUsd,
    trigger: { kind: "routine", routineId: routine.id, label: routine.name, ...(routine.runAs ? { runAsPrincipalId: routine.runAs } : {}) },
    ...(input.organization ? { access: "subscription" as const, payerPrincipalId: input.principalId } : {}),
  };
}

export async function checkClaudeArtifactComments(
  routine: Pick<Routine, "id" | "name" | "botId" | "runAs">,
  principalId: string,
  deps: CommentsCheckDeps,
): Promise<CommentsCheckVerdict> {
  const pages = deps.tracked.watched(principalId);
  if (!pages.length) return { wake: false, reason: "no artifact to watch" };
  const account = deps.account(principalId);
  if ("unavailable" in account) return { wake: false, reason: `no Claude account to read the comments with (${account.unavailable})` };
  const read = deps.read ?? readClaudeArtifactComments;
  const { reads, usage } = await read({ account: { cli: account.cli, env: account.env }, urls: pages.map((page) => page.url) });
  if (usage) {
    deps.book(claudeArtifactCommentsUsageRow({
      routine, principalId, usage, organization: deps.organization, threadId: deps.threadId(),
      ...(account.instanceId ? { instanceId: account.instanceId } : {}),
      ...(deps.botName(routine.botId) ? { botName: deps.botName(routine.botId) } : {}),
    }));
  }
  const waiting: Array<Parameters<typeof claudeArtifactCommentsNote>[0][number] & { confined?: true }> = [];
  for (const page of pages) {
    const result = reads.get(page.url);
    // a page that cannot be read never hides the others
    if (!result?.ok) continue;
    const threads = normalizeCommentThreads(result.result);
    const newest = newestCommentAt(threads);
    if (newest) deps.tracked.noteCommented(principalId, page.url, newest);
    const wanted = threads.filter(threadWantsClaude);
    if (wanted.length) waiting.push({ url: page.url, title: page.title, threads: wanted, ...(page.confined ? { confined: true as const } : {}) });
  }
  if (!waiting.length) return { wake: false, reason: "no comment waits for Claude" };
  // the pages a confined turn published wait for a run of their own, once the others have none
  const ordinary = waiting.filter((page) => !page.confined);
  return ordinary.length ? { wake: true, note: claudeArtifactCommentsNote(ordinary) } : { wake: true, note: claudeArtifactCommentsNote(waiting), confined: true };
}
