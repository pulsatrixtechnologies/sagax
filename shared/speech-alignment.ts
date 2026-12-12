/** Character starts indexed by UTF-16 offset in the text sent for synthesis. */
export type SpeechAlignment = number[];

export function speechAlignment(value: unknown): SpeechAlignment | undefined {
  if (!Array.isArray(value) || !value.length) return undefined;
  let previous = 0;
  for (const time of value) {
    if (typeof time !== "number" || !Number.isFinite(time) || time < previous) return undefined;
    previous = time;
  }
  return value as SpeechAlignment;
}
