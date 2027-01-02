import { CornerDownRight, Pencil, Trash2 } from "lucide-react";

import { webLinksAsLabels } from "../../shared/plain-text";
import type { BotQueuedMessage as QueuedItem } from "../../shared/wire";
import { t } from "@/lib/i18n";
import { replySnippet } from "@/lib/replies";
import { splitTranscriptCitations } from "@/lib/citations";
import { InlineFold } from "./SettingsPrimitives";

/** Direct steering lifts the whole queue. A room only steers its head and never interrupts. */
export function queueNeedsInterrupt(items: readonly { text: string }[], canSteer: boolean, steerImages?: boolean, group = false) {
  return !group && (!canSteer || (!steerImages && items.some(({ text }) => /<attached-image\s/.test(text))));
}

// A queued message with a picture or file carries its <attached-…> tag
// (path included) in its text; the row names the attachment instead.
const ATTACHMENT_TAG = /<attached-(?:image|file)\s/;

function queuedMessageLabel(text: string): string {
  return splitTranscriptCitations(text).citations.length || ATTACHMENT_TAG.test(text) ? replySnippet(text, 500) : webLinksAsLabels(text);
}

export function composerCanSteerQueuedMessages(
  busy: boolean,
  locked: boolean,
  pendingCount: number,
  approvalPending = false,
): boolean {
  return busy && !locked && !approvalPending && pendingCount > 0;
}

/** A room steers when its busy bot can take it, or when no bot is marked busy
 * (the lead waiting on delegated work). Never fall back to Stop and send. */
export function roomSteersQueued(busyEngineCanSteer: boolean, busyBotId: string | null | undefined): boolean {
  return busyEngineCanSteer || !busyBotId;
}

/** How long a just-queued chip accepts a second Enter as "steer it now". */
export const DOUBLE_ENTER_STEER_WINDOW_MS = 1_500;

/** A new chip on a busy steer-capable thread opens the double-Enter
 * window: the words queued because the live steer lost its race (or carried
 * an attachment) can still join the running turn without interrupting it.
 * Rooms and 1:1 threads share the gesture; capability, not the surface,
 * decides whether it applies.
 * Returns the window's expiry, or null when the gesture does not apply. */
export function doubleEnterSteerWindowExpiresAt(
  prevPendingCount: number,
  pendingCount: number,
  busy: boolean,
  canSteer: boolean,
  now = Date.now(),
): number | null {
  if (!busy || !canSteer) return null;
  return pendingCount > prevPendingCount ? now + DOUBLE_ENTER_STEER_WINDOW_MS : null;
}

/** Whether an Enter press is the second one: empty composer, a chip waiting,
 * and inside the window opened when that chip arrived. */
export function doubleEnterSteersQueue(
  windowExpiresAt: number,
  now: number,
  pendingCount: number,
  hasContent: boolean,
): boolean {
  return !hasContent && pendingCount > 0 && now < windowExpiresAt;
}

function QueuedReasonNotes({ items, held }: { items: QueuedItem[]; held: boolean }) {
  return (
    <>
      {held && <p className="px-3 pt-2 text-[12px] text-ink-secondary">{t("composer.queued.roomHeld")}</p>}
      {items.some((item) => item.reason === "group-turn") && (
        <p className="px-3 pt-2 text-[12px] text-ink-secondary">{t("composer.queued.groupTurn")}</p>
      )}
      {items.some((item) => item.reason === "restart") && (
        <p className="px-3 pt-2 text-[12px] text-ink-secondary">{t("composer.queued.restart")}</p>
      )}
      {items.some((item) => item.reason === "capacity") && (
        <p className="px-3 pt-2 text-[12px] text-ink-secondary">{t("composer.queued.capacity")}</p>
      )}
    </>
  );
}

function QueuedItemRow({
  item,
  index,
  count,
  onSteer,
  steerLabel,
  steerDescription,
  steerInterrupts,
  steering,
  onCancel,
  onEdit,
}: {
  item: QueuedItem;
  index: number;
  count: number;
  onSteer?: () => void;
  steerLabel: string;
  steerDescription: string;
  steerInterrupts: boolean;
  steering: boolean;
  onCancel: (queueId: string) => void;
  onEdit?: (queueId: string) => void;
}) {
  const words = queuedMessageLabel(item.text);
  const label = item.application ? `${item.application} · ${words}` : words;
  return (
    <li className="flex min-h-10 min-w-0 items-center gap-2 px-2.5 py-1.5">
      <CornerDownRight
        size={14}
        strokeWidth={1.8}
        className="shrink-0 text-ink-secondary"
        aria-hidden="true"
      />
      <span dir="auto" className="min-w-0 flex-1 truncate text-[14px] text-ink" title={label}>
        {label}
      </span>
      {index === 0 && onSteer && (
        <button
          type="button"
          onClick={onSteer}
          disabled={steering}
          aria-label={steering ? t("composer.queued.steeringAria") : steerInterrupts ? steerLabel : steerDescription}
          title={steerDescription}
          className="ui-press flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[13px] font-medium text-ink-secondary outline-none hover:bg-raised-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60 disabled:cursor-wait disabled:opacity-60"
        >
          <CornerDownRight
            size={13}
            strokeWidth={2}
            className={steering ? "animate-pulse" : undefined}
            aria-hidden="true"
          />
          {steerLabel}
        </button>
      )}
      {onEdit && (
        <button
          type="button"
          onClick={() => onEdit(item.queueId)}
          aria-label={t("composer.queued.editAria", { index: index + 1, count })}
          title={t("composer.queued.editTitle")}
          className="ui-press flex size-7 shrink-0 items-center justify-center rounded-lg text-ink-secondary outline-none hover:bg-raised-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
        >
          <Pencil size={14} aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        onClick={() => onCancel(item.queueId)}
        aria-label={t("composer.queued.deleteAria", { index: index + 1, count })}
        title={t("composer.queued.deleteTitle")}
        className="ui-press flex size-7 shrink-0 items-center justify-center rounded-lg text-ink-secondary outline-none hover:bg-raised-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        <Trash2 size={14} aria-hidden="true" />
      </button>
    </li>
  );
}

/** Messages held by the harness until the running turn settles.
 *
 * The queue sits directly above the composer rather than pretending these
 * words are already part of the transcript. Only its head owns Steer: room
 * queues drain one item at a time, while bot queues coalesce all waiting
 * items into one follow-up. Edit and Delete remain available on every exact
 * queue id: Edit takes the message out of the queue and hands its words back
 * to the composer, so nothing unsent is ever changed behind the harness.
 *
 * Several waiting items collapse to one discreet count line (#5981); opening
 * it lists every item with the same actions as today. One item keeps the
 * single row unchanged.
 */
export function QueuedComposerMessages({
  items,
  onSteer,
  steerMode = "all",
  steering = false,
  steerInterrupts = false,
  held = false,
  onCancel,
  onEdit,
}: {
  items: QueuedItem[];
  onSteer?: () => void;
  steerMode?: "all" | "next";
  steering?: boolean;
  /** True when Steer is backed by an interrupt (engine without live steer):
   * the hint must say what the click really does. */
  steerInterrupts?: boolean;
  /** Room queue held while the room works and cannot steer: stay queued, never Stop. */
  held?: boolean;
  onCancel: (queueId: string) => void;
  /** Pull this queued message back into the composer to tweak or extend it. */
  onEdit?: (queueId: string) => void;
}) {
  if (!items.length) return null;

  const multiple = items.length > 1;
  const steerLabel = steering
    ? t("composer.queued.steering")
    : steerInterrupts
      ? multiple
        ? t(steerMode === "all" ? "composer.queued.stopAndSendAll" : "composer.queued.stopAndSendNext")
        : t("composer.queued.stopAndSend")
      : multiple
        ? steerMode === "all"
          ? t("composer.queued.steerAll")
          : t("composer.queued.steerNext")
        : t("composer.queued.steer");
  const steerDescription = steerInterrupts
    ? multiple
      ? steerMode === "all"
        ? t("composer.queued.steerAllInterruptHint", { count: items.length })
        : t("composer.queued.steerNextInterruptHint")
      : t("composer.queued.steerInterruptHint")
    : multiple
      ? steerMode === "all"
        ? t("composer.queued.steerAllHint", { count: items.length })
        : t("composer.queued.steerNextHint")
      : t("composer.queued.steerHint");

  const list = (
    <ul className="divide-y divide-hairline/25" aria-label={t("composer.queued.list")}>
      {items.map((item, index) => (
        <QueuedItemRow
          key={item.queueId}
          item={item}
          index={index}
          count={items.length}
          onSteer={onSteer}
          steerLabel={steerLabel}
          steerDescription={steerDescription}
          steerInterrupts={steerInterrupts}
          steering={steering}
          onCancel={onCancel}
          onEdit={onEdit}
        />
      ))}
    </ul>
  );

  return (
    <div
      className="relative z-[1] mx-3 -mb-3 max-h-36 overflow-y-auto rounded-t-2xl border border-b-0 border-hairline/40 bg-raised/95 pb-3 shadow-sm backdrop-blur-sm"
      aria-label={
        items.length === 1
          ? t("composer.queued.regionOne")
          : t("composer.queued.regionMany", { count: items.length })
      }
      aria-live="polite"
      data-queued-count={items.length}
    >
      {multiple ? (
        <InlineFold label={t("composer.queued.waitingMany", { count: items.length })} className="px-3 pt-1.5">
          <QueuedReasonNotes items={items} held={held} />
          {list}
        </InlineFold>
      ) : (
        <>
          <QueuedReasonNotes items={items} held={held} />
          {list}
        </>
      )}
    </div>
  );
}
