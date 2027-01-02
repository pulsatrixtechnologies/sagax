import { X } from "lucide-react";
import { t } from "@/lib/i18n";
import { useNetworkOnline } from "@/lib/drafts";
import { useSyncExternalStore, type ReactNode } from "react";
import { useChatColumnClass } from "@/lib/chat-bubble-width";
import { cn } from "@/lib/cn";
import { connectionNotices } from "@/lib/notification-preferences";
import { isDeployOutageQuiet } from "@/lib/deploy-reconnect";
import { plainErrorLine } from "@/lib/plain-error";
import type { AppState } from "@/state/store";

// 2026-10-22: no "Showing saved messages" banner over an archived
// conversation. The messages show as they are; being offline has its own
// line (ChatStaleBanner).

/** One notice, as wide as the conversation's own column. */
function NoticeLine({ children, onDismiss }: { children: ReactNode; onDismiss?: () => void }) {
  return (
    <div className="w-full px-5">
      <div className={useChatColumnClass()}>
        <div role="status" className="mb-2 flex items-start gap-2 rounded-lg border border-hairline/40 bg-panel px-3 py-2 text-[13px] text-ink-secondary">
          <div className="min-w-0 flex-1 break-words">{children}</div>
          {onDismiss && <DismissButton onDismiss={onDismiss} className="hover:text-ink" />}
        </div>
      </div>
    </div>
  );
}

function DismissButton({ onDismiss, className }: { onDismiss: () => void; className: string }) {
  return (
    <button
      type="button"
      onClick={onDismiss}
      aria-label={t("chat.error.dismiss")}
      title={t("chat.error.dismiss")}
      className={cn("relative shrink-0 rounded p-0.5 touch:after:absolute touch:after:-inset-3.5", className)}
    >
      <X size={13} />
    </button>
  );
}

/** The chat and room notice line: a thread or bot reference that no longer
 * resolves. Quiet, not an error; the store clears it after a few seconds. */
export function ChatNotice({ notice }: { notice: AppState["notice"] }) {
  if (!notice) return null;
  return (
    <NoticeLine>
      {notice.kind === "steer-images"
        ? t("composer.queued.steerImagesHeld")
        : notice.kind === "note"
          ? notice.text
          : notice.kind === "bot-gone"
            ? t("thread.botGone")
            : notice.botName ? t("thread.goneShowing", { name: notice.botName }) : t("thread.gone")}
    </NoticeLine>
  );
}

/** The same line for a notice the person must close. It has its own place in
 * the store, so a passing notice shows beside it and neither is lost. */
export function ChatStandingNotice({ notice }: { notice: AppState["standingNotice"] }) {
  return notice && <NoticeLine onDismiss={notice.dismiss}>{notice.text()}</NoticeLine>;
}

/** Calm line while the live stream is down for a short deploy restart.
 * Live events resume from the cursor; no error toast for a sub-30 s outage. */
export function ChatReconnectBanner(props: {
  connected: boolean;
  everConnected: boolean;
  disconnectedAt: number | null;
}) {
  // #2013: the window's connection notice says it (ConnectionNotice); this
  // line stays only for a person who turned those notices off.
  const notices = useSyncExternalStore(connectionNotices.subscribe, connectionNotices.enabled, connectionNotices.enabled);
  if (notices) return null;
  if (props.connected || !props.everConnected) return null;
  if (!isDeployOutageQuiet(props.disconnectedAt)) return null;
  return (
    <div className="w-full px-5">
      <div role="status" data-chat-reconnecting className="mb-2 rounded-lg border border-hairline/40 bg-panel px-3 py-2 text-[13px] text-ink-secondary">
        {t("chat.reconnecting")}
      </div>
    </div>
  );
}

/** Shown while the network is down: what is on screen may be behind, and a
 * message sent now waits in the queue until the connection returns. */
export function ChatStaleBanner() {
  const online = useNetworkOnline();
  if (online) return null;
  return (
    <div className="w-full px-5">
      <div role="status" data-chat-stale className="mb-2 rounded-lg border border-warning/40 bg-panel px-3 py-2 text-[13px] text-ink">
        {t("chat.stale")}
      </div>
    </div>
  );
}

/** The chat and room error line. Callers pass the store error; dismissing
 * clears it, and the store clears it on its own after a few seconds. A
 * machine's words (a bare HTTP status, "Failed to fetch", a JSON body) read
 * as one plain line, with the original under Details. */
export function ChatErrorBanner({ message, onDismiss }: { message: string | null; onDismiss: () => void }) {
  if (!message) return null;
  const plain = plainErrorLine(message);
  return (
    <div className="w-full px-5">
      <div role="alert" className="mb-2 flex items-start gap-2 rounded-lg border border-danger/40 bg-panel px-3 py-2 text-[13px] text-ink">
        <div className="min-w-0 flex-1 break-words">
          <p>{plain ?? message}</p>
          {plain && <details className="mt-1 text-[12px] text-ink-secondary"><summary className="cursor-pointer">{t("chat.error.details")}</summary><p dir="auto" className="mt-1 break-words">{message}</p></details>}
        </div>
        <DismissButton onDismiss={onDismiss} className="hover:bg-danger/10" />
      </div>
    </div>
  );
}
