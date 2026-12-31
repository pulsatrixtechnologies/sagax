import type { Action } from "@/state/store/model";
import type { Notification as Notice } from "../../shared/notification";
import { messageAttention } from "./attention";
import { notificationTypeEnabled } from "./native-notification-payload";
import { attentionSettings } from "./notification-preferences";
import { presentNotification } from "./notify";

/** How long the system may take to say it showed the banner. Some systems
 * and older desktop shells never say. */
export const RECEIPT_WAIT_MS = 10_000;
/** How long the in-app line stays once it was in view. */
export const LINE_STAYS_MS = 6_000;

/** The product insights notice, once per person: the server repeats it at
 * each connection until this page confirms a display.
 *
 * One system banner at most per page. Silence from the system proves
 * nothing, so it never confirms: the in-app line takes over and confirms
 * when it is in view. A page that showed the notice never shows it again: a
 * repeat only sends the receipt again. */
export function createInsightsNotice() {
  let shown = false;
  let bannerTried = false;
  let waiting: ReturnType<typeof setTimeout> | undefined;

  const confirm = () => {
    shown = true;
    clearTimeout(waiting);
    waiting = undefined;
    // A lost or refused receipt goes again with the next repeat.
    void fetch("/api/insights/notice-shown", { method: "POST" }).catch(() => {});
  };

  return (note: Notice, dispatch: (action: Action) => void) => {
    if (shown) return confirm();
    if (waiting !== undefined) return;

    const line = () => {
      clearTimeout(waiting);
      waiting = undefined;
      if (shown) return;
      let seen = false;
      dispatch({
        type: "notice",
        notice: {
          kind: "note", botName: null, text: `${note.title}. ${note.body}`,
          onShown: () => {
            if (seen) return;
            seen = true;
            if (!shown) confirm();
            setTimeout(() => dispatch({ type: "notice", notice: null }), LINE_STAYS_MS);
          },
        },
      });
    };

    if (bannerTried) return line();
    bannerTried = true;
    const settings = attentionSettings();
    if (!notificationTypeEnabled(note.kind, null, settings)) return line();
    const { show: _show, ...attention } = messageAttention({ kind: note.kind, threadId: "", windowFocused: false, activeThreadId: null, settings });
    waiting = setTimeout(line, RECEIPT_WAIT_MS);
    try {
      const handed = presentNotification({
        title: note.title,
        body: note.body,
        attention,
        open: () => {},
        onReceipt: (displayed) => {
          if (!displayed) line();
          else if (!shown) confirm();
        },
      });
      if (!handed) line();
    } catch {
      line();
    }
  };
}

export const showInsightsNotice = createInsightsNotice();
