import type { Action } from "@/state/store/model";
import type { Notification as Notice } from "../../shared/notification";

/** The desktop bridge is fire-and-forget. Use the Web Notification show
 * event for this receipt, including in the desktop renderer. */
export function showInsightsNotice(note: Notice, dispatch: (action: Action) => void) {
  let shown = false;
  const confirm = () => {
    if (shown) return;
    shown = true;
    // A lost receipt leaves the notice pending for the next connection.
    void fetch("/api/insights/notice-shown", { method: "POST" }).catch(() => {});
  };
  const fallback = () => {
    if (shown) return;
    dispatch({
      type: "notice",
      notice: { kind: "note", botName: null, text: `${note.title}. ${note.body}`, onShown: confirm },
    });
  };
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return fallback();
  try {
    const banner = new Notification(note.title, { body: note.body });
    banner.onshow = confirm;
    banner.onerror = fallback;
  } catch {
    fallback();
  }
}
