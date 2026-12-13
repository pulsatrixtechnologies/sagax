// Changed with #7613: scripts/bundle-server.mjs builds two lists where it had
// one ENTRY_POINTS (SERVER_ENTRIES, split in shared chunks, and
// STANDALONE_ENTRIES). An entry point of the server bundle is a file of either.
export function bundleEntryLists(script: string): string[] {
  return [...script.matchAll(/const (?:SERVER|STANDALONE)_ENTRIES = \[([\s\S]*?)\];/g)].map((match) => match[1]!);
}
