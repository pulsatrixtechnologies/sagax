import { t } from "./i18n";

/** Elapsed wall-clock in the page's language: "42 s", "1 m 05 s" (English)
 * or "1 min 05 s" (French). The same words as a step's duration. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  if (total < 60) return t("step.duration.seconds", { seconds: total });
  const minutes = Math.floor(total / 60);
  return t("step.duration.minutes", { minutes, seconds: String(total % 60).padStart(2, "0") });
}
