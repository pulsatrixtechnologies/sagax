import type { WireMessage } from "../../shared/wire.ts";

export async function roomMessagesFor<T = WireMessage>(
  fixture: { api(path: string): Promise<any>; messages(threadId: string): Promise<T[]> },
  roomId: string,
) {
  const { groups } = await fixture.api("/api/bots");
  const room = groups.find((group: { id: string }) => group.id === roomId);
  const threads: string[] = room.tasks.map((task: { threadId: string }) => task.threadId);
  return (await Promise.all(threads.map((id) => fixture.messages(id)))).flat();
}
