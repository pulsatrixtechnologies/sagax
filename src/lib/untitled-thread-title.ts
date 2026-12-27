import { plainTopicTitle } from "../../shared/plain-text";
import { t } from "@/lib/i18n";

/** The sentinel title the server stores for a thread that has no message
 * yet (UNTITLED_THREAD in server/store-titles.ts). A title is data, so it
 * arrives in English; the screens say it in the app language (#10231). The
 * sentinel is frozen server-side, so a thread the person named exactly
 * this reads like the untitled one, which is the sentinel's cost. */
const UNTITLED_THREAD = "New thread";

/** A thread's title as it shows: the untitled sentinel reads in the app
 * language, older titles can still contain clipped document links. */
export function threadTitleForDisplay(title: string | undefined): string {
  if (title !== undefined && title.trim() === UNTITLED_THREAD) return t("task.newShort");
  return plainTopicTitle(title ?? "");
}