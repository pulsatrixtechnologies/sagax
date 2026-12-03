// @ts-nocheck
/** threadFileRefForPath (#1388). Pure move from server/index.ts. */
export type Host = Record<string, any>;

export function createThreadFileRefForPath(getHost: () => Host): any {
/** Find the visible reference that can mint an opaque GET. An exact message
 * stays exact; a delivered attach_file copy may live earlier in the same
 * visible turn and is found by its private stored path. */
function threadFileRefForPath(threadId: string, path: string, messageId?: string) {
  const host = getHost();
  const { activePath, threadFileRefs } = host;

  const directBot = host.store.botByThread(threadId);
  const messages = activePath(host.store.messagesFor(threadId), host.store.activeLeaf(threadId));
  const candidates = messageId
    ? messages.filter((message) => message.id === messageId)
    : [...messages].reverse();
  for (const message of candidates) {
    const found = threadFileRefs([message], directBot?.id).find((candidate) => candidate.path === path);
    if (found) return found;
  }
  return undefined;

}
  return threadFileRefForPath;
}
