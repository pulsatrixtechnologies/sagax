/** A refused save whose server copy is the opened text with lines added
 * (a bot wrote while the person typed). Returns the merged text and the
 * hash to retry with. An earlier line changed, or nothing was added:
 * null, a real conflict. */
export function appendRetryMerge(base: string, typed: string, current: string, currentHash: string): { text: string; hash: string } | null {
  if (!(current.length > base.length && current.startsWith(base))) return null;
  const tail = current.slice(base.length);
  const separator = typed && base.endsWith("\n") && !typed.endsWith("\n") ? "\n" : "";
  return { text: typed + separator + tail, hash: currentHash };
}
