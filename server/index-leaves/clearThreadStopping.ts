// @ts-nocheck
/** clearThreadStopping (#1388). Pure move from server/index.ts. */
export type Host = Record<string, any>;

export function createClearThreadStopping(getHost: () => Host): any {
function clearThreadStopping(threadId: string): void {
  const { stoppingThreads } = getHost();
  const timer = stoppingThreads.get(threadId);
  if (!timer) return;
  clearTimeout(timer);
  stoppingThreads.delete(threadId);
}
  return clearThreadStopping;
}
