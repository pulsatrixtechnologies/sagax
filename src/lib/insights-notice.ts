import type { Action, AppState } from "@/state/store/model";
import type { Notification as Notice } from "../../shared/notification";
import { messageAttention } from "./attention";
import { t } from "./i18n";
import { notificationTypeEnabled } from "./native-notification-payload";
import { attentionSettings } from "./notification-preferences";
import { presentNotification } from "./notify";
import { en } from "@/locales";

/** How long the system may take to say it showed the banner. Some systems
 * and older desktop shells never say. */
export const RECEIPT_WAIT_MS = 10_000;
/** How long the in-app line stays once it was in view. */
export const LINE_STAYS_MS = 6_000;

/** The notice in the interface language. The server writes it in English: a
 * text this build does not know (a newer server) shows as the server sent it,
 * so the page never says something else than what is recorded. */
function wording(note: Notice): { title: string; body: string } {
  const known = note.title === en["settings.privacy.productInsights.noticeTitle"]
    && note.body === en["settings.privacy.productInsights.noticeBody"];
  return known
    ? { title: t("settings.privacy.productInsights.noticeTitle"), body: t("settings.privacy.productInsights.noticeBody") }
    : { title: note.title, body: note.body };
}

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
      const { title, body } = wording(note);
      const notice: AppState["notice"] = {
        kind: "note", botName: null, text: `${title}. ${body}`,
        onShown: () => {
          if (seen) return;
          seen = true;
          if (!shown) confirm();
          setTimeout(() => dispatch({ type: "notice", notice: null, only: notice }), LINE_STAYS_MS);
        },
      };
      dispatch({ type: "notice", notice });
    };

    if (bannerTried) return line();
    bannerTried = true;
    const settings = attentionSettings();
    if (!notificationTypeEnabled(note.kind, null, settings)) return line();
    const { show: _show, ...attention } = messageAttention({ kind: note.kind, threadId: "", windowFocused: false, activeThreadId: null, settings });
    waiting = setTimeout(line, RECEIPT_WAIT_MS);
    try {
      const handed = presentNotification({
        ...wording(note),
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
