// The calm connection notice (#2013, src/lib/connection-notice.ts): a small
// pill at the top of the window, in the app's banner family (card surface,
// hairline and icon in the tone's color, one sentence, an ×), never over the
// composer. It goes by itself when the state clears; × hides it for this
// occurrence. Settings > Notifications > Connection notices turns it off.
//
// #6578: on an organization server's page in the desktop app, "can't reach
// the server" (and the launch screen of a server that never answered) offer
// Personal, this computer's own Sagax, whose bots run here on this
// computer's models. It opens through the bridge the account menu uses.
import { useEffect, useState } from "react";
import { CheckCircle2, CloudOff, Loader2, PlugZap, X } from "lucide-react";

import { PERSONAL_ID, switchAccount, type SwitchBridges } from "@/lib/account-menu";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { CONNECTION_NOTICE_DEBOUNCE_MS, useConnectionNotice, type ConnectionNoticeKind } from "@/lib/connection-notice";

type Kind = ConnectionNoticeKind | "reconnected";

const TONE: Record<Kind, string> = {
  updating: "border-accent/35 text-accent-text",
  server_unreachable: "border-warning/40 text-warning",
  perspicax_unreachable: "border-warning/40 text-warning",
  reconnected: "border-success/40 text-success",
};

export function connectionNoticeText(kind: Kind): string {
  switch (kind) {
    case "updating": return t("connectionNotice.updating");
    case "server_unreachable": return t("connectionNotice.serverUnreachable");
    case "perspicax_unreachable": return t("connectionNotice.perspicaxUnreachable");
    case "reconnected": return t("connectionNotice.reconnected");
  }
}

/** This page is an organization server's, drawn by the desktop app: its
 * bridge opens Personal, and only Personal's own page has the saved servers. */
export function canOpenPersonalHere(bridge: SwitchBridges | undefined = typeof window === "undefined" ? undefined : window.ogb): boolean {
  return Boolean(bridge?.accounts?.openPersonal) && !bridge?.environments;
}

export function openPersonal() {
  void switchAccount(PERSONAL_ID, window.ogb).catch(() => {});
}

/** One notice, drawn from its kind (also the gallery's and the captures').
 * `onOpenPersonal`: the server is unreachable and Personal can take over. */
export function ConnectionNoticePill({ kind, onDismiss, onOpenPersonal }: { kind: Kind; onDismiss: () => void; onOpenPersonal?: () => void }) {
  const Icon = kind === "updating" ? Loader2 : kind === "reconnected" ? CheckCircle2 : kind === "perspicax_unreachable" ? PlugZap : CloudOff;
  return (
    <div
      role="status"
      aria-live="polite"
      data-connection-notice={kind}
      className={cn(
        "connection-notice pointer-events-auto flex items-center gap-2.5 rounded-full border bg-elevated py-1.5 pl-3 pr-1.5 text-[13px] shadow-lg shadow-black/10 backdrop-blur",
        onOpenPersonal ? "max-w-[min(600px,calc(100vw-32px))]" : "max-w-[min(440px,calc(100vw-32px))]",
        TONE[kind],
      )}
    >
      <Icon size={15} aria-hidden className={cn("shrink-0", kind === "updating" && "animate-spin [animation-duration:1.6s]")} />
      <span className="min-w-0 flex-1 truncate text-ink">{connectionNoticeText(kind)}</span>
      {onOpenPersonal && (
        <button
          type="button"
          data-connection-notice-action="personal"
          onClick={onOpenPersonal}
          className="window-no-drag shrink-0 rounded-full px-2.5 py-0.5 font-medium hover:bg-warning/10"
        >
          {t("connectionNotice.openPersonal")}
        </button>
      )}
      <button
        type="button"
        onClick={onDismiss}
        aria-label={t("connectionNotice.dismiss")}
        title={t("connectionNotice.dismiss")}
        className="window-no-drag grid size-6 shrink-0 place-items-center rounded-full text-ink-secondary hover:bg-hover hover:text-ink"
      >
        <X size={13} aria-hidden />
      </button>
    </div>
  );
}

/** Mounted once by the app shell. */
export function ConnectionNotice() {
  const notice = useConnectionNotice();
  if (!notice) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[14px] z-[85] mx-auto w-fit" data-connection-notice-layer>
      <ConnectionNoticePill
        key={notice.kind}
        kind={notice.kind}
        onDismiss={notice.dismiss}
        {...(notice.kind === "server_unreachable" && canOpenPersonalHere() ? { onOpenPersonal: openPersonal } : {})}
      />
    </div>
  );
}

/** The launch screen of an organization server that has not answered yet
 * (ShellLayout): after the notice's own wait, one line and Open Personal. */
export function LaunchOpenPersonal() {
  const [due, setDue] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setDue(true), CONNECTION_NOTICE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!due) return null;
  return (
    <div data-launch-open-personal className="flex max-w-sm flex-col items-center gap-2 text-center text-[13px]">
      <p>{t("connectionNotice.personalHint")}</p>
      <button type="button" className="ui-button" onClick={openPersonal}>{t("connectionNotice.openPersonal")}</button>
    </div>
  );
}
