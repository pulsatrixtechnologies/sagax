// Round lock beside the conversation header pill while this bot is on a
// voice call (#5982). Reuses the confidential-thread action: once on, the
// thread stays confidential (server refuses turning it off).
import { useState } from "react";
import { Lock } from "lucide-react";
import { CIRCLE_BUTTON } from "@/lib/circle-button";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { openThreadConfidential } from "@/lib/confidential-thread";
import { useOnCall } from "@/lib/call";
import { useShowThreads } from "@/lib/thread-preferences";
import { type Bot } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { ConfirmDialog } from "./ConfirmDialog";

export function CallHeaderLock({ bot }: { bot: Bot }) {
  const dispatch = useStoreDispatch();
  const onCall = useOnCall() === bot.id;
  const confidential = openThreadConfidential(bot);
  const [ask, setAsk] = useState(false);
  // Thread mode only (M-20261204-024): in the single unified chat the lock is
  // not drawn; the thread menu's "Make confidential" is the action there.
  const showThreads = useShowThreads();
  if (!onCall || !showThreads) return null;
  return (
    <>
      <button
        type="button"
        data-call-header-lock=""
        aria-pressed={confidential}
        aria-label={confidential ? t("confidential.menuIs") : t("confidential.make")}
        title={confidential ? t("confidential.menuIsHint") : t("confidential.make")}
        disabled={confidential}
        onClick={() => { if (!confidential) setAsk(true); }}
        className={cn(CIRCLE_BUTTON, confidential && "bg-circle-hover text-ink")}
      >
        <Lock size={16} strokeWidth={1.75} aria-hidden />
      </button>
      <ConfirmDialog
        open={ask}
        tone="neutral"
        icon={<Lock size={14} />}
        title={t("confidential.confirmTitle")}
        body={t("confidential.confirmBody")}
        confirmLabel={t("confidential.confirm")}
        onCancel={() => setAsk(false)}
        onConfirm={() => {
          setAsk(false);
          dispatch({ type: "makeTaskConfidential", botId: bot.id, threadId: bot.threadId });
        }}
      />
    </>
  );
}
