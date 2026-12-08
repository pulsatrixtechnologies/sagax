// Display form of a voice name. The identifier sent to a server is never
// this string. A name that already contains a capital stays as given. A
// provider's own label (ownLabel) stays as given, even when it is lowercase.

const HAS_UPPER = /\p{Lu}/u;
const FIRST_LOWER = /\p{Ll}/u;

export function displayVoiceName(name: string, options?: { ownLabel?: boolean }): string {
  if (!name || options?.ownLabel || HAS_UPPER.test(name)) return name;
  return name.replace(FIRST_LOWER, (letter) => letter.toLocaleUpperCase("en"));
}
