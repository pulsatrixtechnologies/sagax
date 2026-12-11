// #6615: while the server has not answered yet, the queued line is on the
// connecting screen, and the person can remove it before it goes out.
import { X } from "lucide-react";
import { useSyncExternalStore } from "react";
import { t } from "@/lib/i18n";
import {
  dismissQueuedSend,
  launchWaitingSnapshot,
  localDraftStore,
  subscribeLaunchQueue,
  waitingLabel,
} from "@/lib/failed-send-keep";

export function LaunchWaitingSends() {
  const rows = useSyncExternalStore(subscribeLaunchQueue, launchWaitingSnapshot, () => []);
  if (rows.length === 0) return null;
  return (
    <div data-waiting-server="" className="flex w-full max-w-sm flex-col gap-2">
      {rows.map((row) => (
        <div
          key={row.send.id}
          className="flex items-center gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[12.5px] text-danger"
        >
          <span className="min-w-0 flex-1 truncate">{waitingLabel(row.send)}</span>
          <button
            type="button"
            onClick={() => {
              const store = localDraftStore();
              if (store) dismissQueuedSend(store, row.personKey, row.draftId, row.send.id);
            }}
            aria-label={t("composer.failed.dismissAria")}
            title={t("composer.failed.dismiss")}
            className="flex size-5 shrink-0 items-center justify-center rounded hover:bg-danger/10"
          >
            <X size={13} strokeWidth={2.5} />
          </button>
        </div>
      ))}
    </div>
  );
}
