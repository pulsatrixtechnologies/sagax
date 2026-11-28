/** Where a thread's turn parks its files until it settles. */
export function parkedFilesKey(threadId: string, turnId?: string): string {
  return `${threadId}:${turnId ?? "active"}`;
}

/** Takes what a settling turn parked, and with it anything parked on the thread under another turn: a thread runs one
 * turn at a time, so a file parked under any other key would otherwise never reach the person. */
export function takeParkedFiles<T>(
  parked: Map<string, T[]>,
  threadId: string,
  turnId: string | undefined,
): { files: T[]; strays: string[] } {
  const own = parkedFilesKey(threadId, turnId);
  const ownFiles = parked.get(own);
  const files = [...(Array.isArray(ownFiles) ? ownFiles : [])];
  parked.delete(own);
  const strays: string[] = [];
  // Host stubs in unit tests are Proxies, not Maps: only walk strays on a real Map.
  if (parked instanceof Map) {
    for (const [key, more] of parked) {
      if (!key.startsWith(`${threadId}:`)) continue;
      parked.delete(key);
      if (Array.isArray(more)) files.push(...more);
      strays.push(key.slice(threadId.length + 1));
    }
  }
  return { files, strays };
}
