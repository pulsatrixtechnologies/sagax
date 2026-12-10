// The unfolded body of the code task card (#15, lot 4a, D-20261209-011): the
// request sent to the task, its calls with their state and duration (the
// coding chat's own rows), and the task's answers (text and diffs), all
// inside the card, read only. Presentational: CodeTaskBodyLive reads the
// task's thread for the card; the gallery feeds it fixed rows.
import { useEffect, useMemo } from "react";
import { Loader2 } from "lucide-react";

import type { BotActivityStep, BotCodeWork } from "../../shared/bot-activity";
import { codingRoot, codingRows, stepMessages, type CodingRow } from "@/lib/coding-chat";
import { codeTaskWords } from "@/lib/code-task-card";
import { useSideTranscript } from "@/lib/use-side-transcript";
import { t } from "@/lib/i18n";
import { ChatMarkdown } from "./ChatMarkdown";
import { ToolLine } from "./coding/ToolLine";

const LABEL = "mb-1 text-[11px] font-medium uppercase tracking-wide text-ink-tertiary";
const INSET = "rounded-lg bg-inset px-2.5 py-2 text-[13px] leading-5 text-ink";

export function CodeTaskBody({ rows, live, loaded = true, failed = false, botId }: { rows: readonly CodingRow[]; live: boolean; loaded?: boolean; failed?: boolean; botId?: string }) {
  const { request, replies } = codeTaskWords(rows);
  const steps = rows.filter((row): row is Exclude<CodingRow, { kind: "line" }> => row.kind !== "line");
  return (
    <div data-code-task-body className="flex min-w-0 flex-col gap-3 border-t border-hairline/40 pt-3">
      {request?.text && (
        <section data-code-task-request className="min-w-0">
          <div className={LABEL}>{t("codeTask.request")}</div>
          <div dir="auto" className={`${INSET} whitespace-pre-wrap break-words`}>{request.text}</div>
        </section>
      )}
      {steps.length > 0 && (
        <section data-code-task-steps aria-label={t("codeTask.steps")} className="flex min-w-0 flex-col">
          {steps.map((row) => <ToolLine key={row.id} row={row} live={live} />)}
        </section>
      )}
      {replies.length > 0 && (
        <section data-code-task-replies className="min-w-0">
          <div className={LABEL}>{t("codeTask.replies")}</div>
          <div className="flex flex-col gap-2">
            {replies.map((reply) => (
              <div key={reply.id} data-code-task-reply className={`${INSET} break-words`}>
                <ChatMarkdown text={reply.text ?? ""} botId={botId} />
              </div>
            ))}
          </div>
        </section>
      )}
      {rows.length === 0 && failed && (
        <div role="status" data-code-task-failed className="text-[12px] text-ink-secondary">{t("sideThread.loadFailed")}</div>
      )}
      {!loaded && !failed && rows.length === 0 && (
        <div role="status" data-code-task-loading className="flex items-center gap-2 text-[12px] text-ink-secondary">
          <Loader2 size={14} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
          {t("sideThread.loading")}
        </div>
      )}
    </div>
  );
}

export interface CodeTaskThread { rows: CodingRow[]; loaded: boolean; failed: boolean }

/** Reads the task's own thread once the card has been opened and keeps following it (the folded line and the
 * open body read the same rows). When the thread cannot be read, the calls the activity entry carries stand in,
 * as the coding chat does. Draws nothing. */
export function CodeTaskThreadReader({ threadId, botId, botName, code, steps, onThread }: {
  threadId: string; botId: string; botName: string; code?: BotCodeWork; steps: readonly BotActivityStep[]; onThread: (thread: CodeTaskThread) => void;
}) {
  const transcript = useSideTranscript(threadId);
  const rows = useMemo(() => {
    const messages = transcript.failed ? stepMessages(steps, botId, botName) : transcript.messages;
    return codingRows(messages, codingRoot(messages, code));
  }, [transcript.messages, transcript.failed, steps, botId, botName, code]);
  const { loaded, failed } = transcript;
  useEffect(() => { onThread({ rows, loaded, failed }); }, [rows, loaded, failed, onThread]);
  return null;
}
