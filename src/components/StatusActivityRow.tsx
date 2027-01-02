import { useEffect, useState } from "react";
import { Info, RefreshCw, X } from "lucide-react";
import { canEditConfig } from "@/lib/viewer";
import { useStoreFields } from "@/state/store-selector";
import { t } from "@/lib/i18n";
import { dismissNotice, noticeDismissed } from "@/lib/usage-notices";
import { isHiddenStatusActivity, sandboxWakeElapsed, sandboxWakeLineText, sandboxWakeLiveLine, statusActivity } from "@/lib/activity-runs";
import type { Message } from "@/state/store";
import { CancelledTurnRow } from "./CancelledTurnRow";
import { HeavyTeamRow } from "./HeavyTeamRow";

function RoomReplyHint() {
  const { config } = useStoreFields("config");
  return canEditConfig(config) ? t("chat.roomReplyChange") : t("chat.roomReplyAsk");
}

/** An engine's own word about this conversation: automatic recovery moved it
 * to another engine, or the engine runs another model than the one saved.
 * Always shown, whatever Settings → Tool calls says. A stopped turn is the
 * quiet line, not this bordered notice. */
export function StatusActivityRow({ message, transcript, busy = false }: { message: Message; transcript?: readonly Message[]; busy?: boolean }) {
  // 2026-11-05 (JC): the person can close the notice; it stays closed
  const key = `status-activity:${message.id}`;
  const [closed, setClosed] = useState(() => noticeDismissed(key));
  // QA 0.8.66 F1: a cold start counts its seconds while the turn waits on it
  const [now, setNow] = useState(() => Date.now());
  const elapsed = transcript ? sandboxWakeElapsed(message, transcript, busy, now) : null;
  // #3296: a live wait row says what it waits for and since when, and counts
  const live = sandboxWakeLiveLine(message, busy);
  const ticking = elapsed !== null || live !== null;
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);
  // #4901: a Heavy run is no notice to close: its own row, the panel's door
  if (message.tool?.team) return <HeavyTeamRow message={message} busy={busy} />;
  if (closed || isHiddenStatusActivity(message)) return null;
  const status = live
    ? { kind: "notice" as const, text: sandboxWakeLineText(live, now) }
    : elapsed !== null
      ? { kind: "notice" as const, text: t("chat.sandboxWakingElapsed", { seconds: String(elapsed) }) }
      : statusActivity(message);
  if (!status) return null;
  if (status.kind === "stopped") return <CancelledTurnRow />;
  const Icon = status.kind === "recovery" ? RefreshCw : Info;
  return (
    <div role="status" className="flex w-fit max-w-full items-start gap-2 rounded-xl border border-hairline/40 bg-panel px-3 py-2 text-[13px] text-ink-secondary">
      <Icon size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
      <span className="min-w-0 break-words">{status.text}{message.tool?.roomReplyLimit !== undefined && <> <RoomReplyHint /></>}</span>
      <button
        type="button"
        aria-label={t("common.close")}
        title={t("common.close")}
        className="-mr-1 mt-px shrink-0 rounded p-0.5 text-ink-tertiary hover:bg-inset hover:text-ink-secondary"
        onClick={() => { dismissNotice(key); setClosed(true); }}
      >
        <X size={12} aria-hidden="true" />
      </button>
    </div>
  );
}
