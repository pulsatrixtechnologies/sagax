// How an entry of a memory file names the conversation it came from.

/** A thread title can hold anything; keep it to one short line with no
 * separator in it, so the prefix stays unambiguous when read back. */
export function cleanSource(source: string | undefined): string {
  return (source ?? "").replace(/·/g, "-").replace(/\s+/g, " ").trim().slice(0, 80);
}

/** Where an entry came from, as the person will read it in MEMORY.md:
 * the room's name, else the thread's title, else the bare thread id when
 * nothing names the conversation. */
export function memorySourceLabel(from: { room?: { name: string }; task?: { title: string }; threadId: string }): string {
  // Shortened BEFORE quoting, so a long title never leaves an unclosed
  // quote in the entry when the source is capped.
  const short = (name: string) => JSON.stringify(name.length > SOURCE_NAME_MAX ? `${name.slice(0, SOURCE_NAME_MAX)}…` : name);
  if (from.room) return `room ${short(from.room.name)}`;
  if (from.task?.title) return `chat ${short(from.task.title)}`;
  return `thread ${from.threadId}`;
}

/** That label as an entry writes it. */
export function memorySourceText(from: Parameters<typeof memorySourceLabel>[0]): string {
  return cleanSource(memorySourceLabel(from));
}

/** Enough of a title to recognise the conversation; titles can be 80. */
const SOURCE_NAME_MAX = 60;
