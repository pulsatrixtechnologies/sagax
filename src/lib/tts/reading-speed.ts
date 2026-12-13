import { READ_ALOUD_SPEEDS } from "./read-aloud-playback";

export function readingSpeed(botId: string, next?: number): number {
  const key = "sagax.readAloud.speed." + botId;
  try {
    if (next !== undefined) {
      if (next === 1) localStorage.removeItem(key);
      else localStorage.setItem(key, String(next));
    }
    const stored = Number(localStorage.getItem(key));
    return READ_ALOUD_SPEEDS.find(rate => rate === stored) ?? 1;
  } catch {
    return 1;
  }
}
