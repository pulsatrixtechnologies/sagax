/** Sets `key` in `map` as its newest entry and, past `max` entries, drops the oldest one: what the server remembers
 * per room, bot or run stays bounded however long it runs, and an entry used again is the last to go. */
export function keepBounded<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > max) map.delete(map.keys().next().value as K);
}
