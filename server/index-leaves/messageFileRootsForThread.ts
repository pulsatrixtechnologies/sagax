// @ts-nocheck
/** messageFileRootsForThread (#1388). Pure move from server/index.ts. */
import { messageFileRoots } from "../messages/message-file.ts";
import { mayReadProjects } from "../projects/project-paths.ts";
import { threadOwner } from "../threads/thread-privacy.ts";
export type Host = Record<string, any>;

export function createMessageFileRootsForThread(getHost: () => Host): any {
/** The host folders a bot's own files may be read from in one conversation:
 * the conversation's pinned or configured working folder, the bot's own
 * workspace, and the private attachment store. */
function messageFileRootsForThread(senderId: string, threadId: string) {
  const host = getHost();
  const { ATTACHMENTS_DIR, workspaceDir } = host;

  const directBot = host.store.botByThread(threadId);
  const group = directBot ? undefined : host.store.groupByThread(threadId);
  let pinnedCwd: string | null | undefined;
  let configuredCwd: string | undefined;
  if (directBot) {
    pinnedCwd = host.store.taskByThread(directBot.id, threadId)?.cwd;
    configuredCwd = directBot.cwd;
  } else if (group) {
    const task = host.store.groupTaskByThread(group.id, threadId);
    pinnedCwd = task ? task.pinnedCwd : group.threadId === threadId ? group.pinnedCwd : undefined;
    configuredCwd = group.cwd;
  }
  return messageFileRoots({
    senderWorkspace: workspaceDir(senderId),
    attachments: ATTACHMENTS_DIR,
    pinnedCwd,
    configuredCwd
  });

}
  return messageFileRootsForThread;
}

/** M-20261216-012: everyone a conversation's files reach, in lower case. A
 * bot thread: its person (threadOwner, the bot's person for its main
 * thread). A room: its people, its owner and creator, and the person of
 * each bot in it (a bot of another person carries them there). */
export function createConversationPeople(getHost: () => Host): (threadId: string) => string[] {
  return function conversationPeople(threadId: string): string[] {
    const host = getHost();
    const key = (id: unknown) => typeof id === "string" ? id.trim().toLowerCase() : "";
    const direct = host.store.botByThread(threadId);
    const people = direct
      ? [threadOwner(host.store.taskByThread(direct.id, threadId), host.effectiveBotOwner(direct))]
      : (() => {
        const room = host.store.groupByThread(threadId);
        if (!room) return [];
        const bots = (room.memberIds ?? []).map((id: string) => host.store.bot(id)).filter(Boolean);
        return [...(room.humanIds ?? []), room.ownerId, room.createdBy, ...bots.map((bot) => host.effectiveBotOwner(bot))];
      })();
    return [...new Set(people.map(key).filter(Boolean))];
  };
}

/** The conversation's verdict on a project's folder, for the roots above:
 * the bot workspaces whose projects/ a read of this conversation's files
 * leaves out (message-file.ts `closedProjects`). Open only when everyone
 * the conversation reaches and every reader named (the turn's person, the
 * person opening a link) is the bot's person (mayReadProjects, the rule of
 * workspace_read). A server of one person shuts nothing. */
export function createClosedProjectsForThread(getHost: () => Host): (botId: string, threadId: string, readers?: ReadonlyArray<string | undefined>) => string[] {
  const conversationPeople = createConversationPeople(getHost);
  return function closedProjectsForThread(botId: string, threadId: string, readers: ReadonlyArray<string | undefined> = []): string[] {
    const host = getHost();
    if (host.IDENTITY?.kind !== "perspicax") return [];
    const bot = host.store.bot(botId);
    const workspace = host.workspaceDir(botId);
    if (!bot) return [workspace];
    return mayReadProjects([...conversationPeople(threadId), ...readers], host.effectiveBotOwner(bot)) ? [] : [workspace];
  };
}
