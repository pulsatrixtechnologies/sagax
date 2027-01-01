import type { WireMessage as Message } from "../../shared/wire.ts";

export function branchPath(messages: readonly Message[], leafId: string | null): Message[] {
  const byId = new Map(messages.map((m) => [m.id, m]));
  const path: Message[] = [];
  let cur = leafId ? byId.get(leafId) : undefined;
  while (cur) {
    path.push(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return path.reverse();
}

/** A tie goes to the last child appended, even on a coarse clock. */
export function newestBranchLeaf(messages: readonly Message[], messageId: string): string {
  let cur = messageId;
  for (;;) {
    const children = messages.filter((m) => m.parentId === cur);
    if (!children.length) break;
    cur = children.reduce((a, b) => (b.at >= a.at ? b : a)).id;
  }
  return cur;
}
