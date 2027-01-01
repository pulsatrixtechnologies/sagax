// What a task waits on from the person, at the head of its sheet
// (2026-10-29): an approval or a question, the task's own or one of its
// sub-agents', with its answers right there. The approval is the
// conversation's own card (PendingApprovalBox: same words, same Allow and
// Deny, same remembered rules) and the question its own card (QuestionCard
// when the card carries a question list, otherwise OptionCard),
// so an answer here is the same answer. A run that waits without a card
// the sheet can read (a routine's own question) shows what it asks and
// opens the bot's chat ("Open {bot}'s chat", never a thread, #2936).
import { Hand, ExternalLink, GitFork } from "lucide-react";
import { useLayoutEffect, useState } from "react";

import { approvalSurfaceKey, followRequest, useApprovalLocations } from "@/lib/approval-visibility";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { usePinnedHeldNearby } from "@/lib/pinned-waiting";
import { taskWaitingFace } from "@/lib/waiting-card-face";
import type { WaitingItem } from "@/lib/use-waiting-cards";
import { groupWaitingCards } from "../../../shared/waiting-items";
import { WaitingCardFold } from "../WaitingCardFold";
import type { Bot } from "@/state/store";
import { CardMarkdown } from "../CardMarkdown";
import { OptionCard } from "../OptionCard";
import { PendingApprovalBox } from "../PendingApproval";
import { approvalPlace, useStepper } from "../pending-approvals";
import { QuestionCard } from "../QuestionCard";
import { PILL } from "../SettingsPrimitives";

export type WaitingNote = { kind: "note"; text: string; threadId?: string; botId: string; from?: string };

/** What the person is asked for, from the items at the head. */
export function waitingKind(items: readonly (WaitingItem | WaitingNote)[]): "approval" | "question" | undefined {
  if (items.some((item) => item.kind === "approval")) return "approval";
  if (items.some((item) => item.kind === "question" || item.kind === "note")) return "question";
  return undefined;
}

/** #4204, the owner's rule: an ask the pinned card over the box holds is
 * drawn there only, never a second time in a "Waiting on you" head. What
 * the head draws of `items`; its holder leaves its slot out when empty. */
export function useWaitingNotPinned<T extends WaitingItem | WaitingNote>(items: readonly T[]): readonly T[] {
  useLayoutEffect(() => {
    for (const item of items) if (item.kind === "approval") followRequest(item.pending.message, item.pending.threadId ?? item.threadId);
  }, [items]);
  const held = usePinnedHeldNearby();
  const { locations, answered, modal } = useApprovalLocations();
  if (held.size === 0 && locations.size === 0 && answered.size === 0 && !modal) return items;
  return items.filter((item) => item.kind === "approval"
    ? !modal && !held.has(item.pending.message.id) && !locations.has(approvalSurfaceKey(item.pending.message, item.pending.threadId ?? item.threadId)) && !answered.has(approvalSurfaceKey(item.pending.message, item.pending.threadId ?? item.threadId))
    : item.kind !== "question" || !held.has(item.message.id));
}

export function WaitingOnYou({ items, threadId, botFor, onCancel, onOpenThread, className }: {
  items: readonly (WaitingItem | WaitingNote)[];
  /** The task's own thread: the approval box answers there unless the
   * card names another (a sub-agent's). */
  threadId: string;
  botFor: (botId: string) => Bot | undefined;
  /** Stop the task from the approval card ("cancel the turn"). */
  onCancel: () => void;
  onOpenThread?: (botId: string, threadId: string) => void;
  className?: string;
}) {
  const shown = useWaitingNotPinned(items);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const approvalItems = shown.filter((item): item is Extract<WaitingItem, { kind: "approval" }> => item.kind === "approval");
  const approvalGroups = groupWaitingCards(approvalItems, taskWaitingFace);
  const visibleApprovals = approvalGroups.map((group) => group.visible.pending);
  // The box shows one approval at a time. Only that head's fold is drawn:
  // the others belong to heads the stepper is not showing. Both start at
  // the first head, and a click moves them together.
  const [active, setActive] = useStepper(visibleApprovals);
  if (shown.length === 0) return null;
  const questionGroups = groupWaitingCards(
    shown.filter((item): item is Extract<WaitingItem, { kind: "question" }> => item.kind === "question"),
    taskWaitingFace,
  );
  const questionByHead = new Map(questionGroups.map((group) => [group.visible, group]));
  const toggle = (key: string) => {
    setOpen((was) => {
      const next = new Set(was);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const botForPending = (pending: Extract<WaitingItem, { kind: "approval" }>["pending"]) =>
    botFor(items.find((item) => item.kind === "approval" && item.pending === pending)?.botId ?? "");
  const activeGroup = approvalGroups[active];
  const activeKey = activeGroup ? JSON.stringify([activeGroup.visible.threadId, approvalPlace(activeGroup.visible.pending)]) : "";
  return (
    <section data-task-waiting={shown.length} aria-labelledby="task-waiting-title" className={cn("flex flex-col gap-2 rounded-2xl border border-warning/50 bg-warning/[0.07] px-4 pb-3 pt-3", className)}>
      <h3 id="task-waiting-title" className="flex items-center gap-1.5 text-[13px] font-semibold leading-[18px] text-ink">
        <Hand size={14} aria-hidden="true" className="text-warning" />
        {t("task.sheet.waiting")}
      </h3>
      {approvalItems.length > 0 && (
        <div data-task-waiting-approvals={approvalItems.length} className="-mb-2">
          <PendingApprovalBox
            approvals={visibleApprovals}
            threadId={threadId}
            botFor={botForPending}
            onCancelTurn={onCancel}
            onActiveRequest={setActive}
          />
          {activeGroup && (
            <WaitingCardFold
              key={activeKey}
              count={activeGroup.folded.length}
              open={open.has(activeKey)}
              onToggle={() => toggle(activeKey)}
            >
              <div data-waiting-folded="">
                <PendingApprovalBox
                  approvals={activeGroup.folded.map((item) => item.pending)}
                  threadId={threadId}
                  botFor={botForPending}
                  onCancelTurn={onCancel}
                />
              </div>
            </WaitingCardFold>
          )}
        </div>
      )}
      {shown.filter((item) => item.kind !== "approval").map((item) => {
        if (item.kind === "question") {
          const group = questionByHead.get(item);
          const key = JSON.stringify([item.threadId, item.message.card?.requestId ?? item.message.id]);
          if (!group) return null;
          return (
            <div key={key} data-waiting-group={item.message.id}>
              <TaskQuestion item={group.visible} bot={botFor(group.visible.botId)} />
              <WaitingCardFold count={group.folded.length} open={open.has(key)} onToggle={() => toggle(key)}>
                {group.folded.map((folded) => (
                  <div key={folded.message.id} data-waiting-folded="">
                    <TaskQuestion item={folded} bot={botFor(folded.botId)} />
                  </div>
                ))}
              </WaitingCardFold>
            </div>
          );
        }
        return (
          <div key={`${item.threadId ?? "run"}:${item.text}`} data-task-waiting-item={item.kind} className="flex flex-col gap-1.5">
            {item.from && (
              <p data-task-waiting-from={item.threadId} className="flex items-center gap-1.5 text-[11.5px] text-ink-secondary">
                <GitFork size={12} aria-hidden="true" />
                <span className="truncate">{t("task.sheet.waiting.from", { title: item.from })}</span>
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* M-20261119-045: the bot's words, drawn as in its bubble */}
              <CardMarkdown text={item.text} className="flex-1 text-[13px] leading-[18px] text-ink" />
              {item.threadId && onOpenThread && (
                <button type="button" data-task-waiting-open onClick={() => onOpenThread(item.botId, item.threadId!)} className={cn(PILL, "gap-1.5")}>
                  <ExternalLink size={13} aria-hidden="true" />
                  {t("approvals.openChat", { bot: botFor(item.botId)?.name ?? "" })}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}

function TaskQuestion({ item, bot }: { item: Extract<WaitingItem, { kind: "question" }>; bot: Bot | undefined }) {
  const questions = item.message.card?.questionRequest?.questions;
  // A question list is the structured card. Without one, QuestionCard draws
  // nothing, so a card that only has flat options keeps OptionCard.
  const structured = Array.isArray(questions) && questions.length > 0;
  return (
    <div data-task-waiting-item="question" className="flex flex-col gap-1.5">
      {item.from && (
        <p data-task-waiting-from={item.threadId} className="flex items-center gap-1.5 text-[11.5px] text-ink-secondary">
          <GitFork size={12} aria-hidden="true" />
          <span className="truncate">{t("task.sheet.waiting.from", { title: item.from })}</span>
        </p>
      )}
      <div className="[&>*]:max-w-none">
        {structured
          ? <QuestionCard threadId={item.threadId} bot={bot} message={item.message} />
          : <OptionCard botId={item.botId} threadId={item.threadId} message={item.message} />}
      </div>
    </div>
  );
}
