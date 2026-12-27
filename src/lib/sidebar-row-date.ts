// The date of a sidebar conversation row (#9901): the time today, "Yesterday",
// else the day, with its year once it is not this one.
import { formatTime } from "@/state/store";
import { activeLocale, t } from "@/lib/i18n";
import { localDay } from "@/lib/transcript-derivations";

export function sidebarRowDate(at: number, now: number = Date.now()): string {
  const days = localDay(now) - localDay(at);
  if (days === 0) return formatTime(at);
  if (days === 1) return t("chat.day.yesterday");
  const date = new Date(at);
  return date.toLocaleDateString(activeLocale(), {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }),
  });
}
