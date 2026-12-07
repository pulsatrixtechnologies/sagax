import type { KeyboardEvent, MouseEvent } from "react";

import { t } from "@/lib/i18n";
import { navigate } from "@/lib/view-transitions";
import { openNotificationTarget, type Bot } from "@/state/store";
import { shallowEqual, useStoreDispatch, useStoreSelector } from "@/state/store-selector";

import { teammateWaitLine, teammateWaitTarget } from "./preview";

/** A bot row's "Waiting on Geo: ..." line. #6031 asked that a click on the
 * status open the conversation that holds the awaited work: with exactly one
 * awaited teammate, the line is its own button to that teammate's
 * conversation. The row around it always opens its own bot (M-20261207-029:
 * from 0.8.190 a click anywhere on the row jumped to the teammate, and the
 * waiting bot could no longer be opened from its row). Several teammates
 * name no single one, so the line stays plain text. */
export function TeammateWaitStatus({ bot, showThreads, onOpen }: {
  bot: Bot;
  showThreads: boolean;
  /** The row's own after-open step (the phone drawer closes). */
  onOpen?: () => void;
}) {
  const dispatch = useStoreDispatch();
  // the teammate's own record, read bot by bot, never the whole list, or
  // every waiting row would redraw on every other bot's wire update
  const awaited = useStoreSelector((current) => {
    const target = teammateWaitTarget(bot);
    if (!target) return null;
    // a room member known by name only has no conversation to open
    const other = current.bots.find((candidate) => candidate.id === target.botId && candidate.publicProfile !== true);
    // a server that names no conversation still has the teammate's own one
    return other ? { botId: target.botId, threadId: target.threadId ?? other.threadId, other } : null;
  }, shallowEqual);
  const line = teammateWaitLine(bot);
  if (!awaited) return <span dir="auto" className="truncate">{line}</span>;
  const open = (event: MouseEvent) => {
    // the status's own click: the row's click would open the waiting bot
    event.stopPropagation();
    navigate(() => {
      openNotificationTarget(dispatch, { botId: awaited.botId, threadId: awaited.threadId }, { bots: [awaited.other, bot], groups: [] }, showThreads, { runDetail: false });
      onOpen?.();
    });
  };
  // Enter and Space press this button (its native click), not the row
  const keepKeys = (event: KeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") event.stopPropagation();
  };
  const label = t("room.openBot", { name: awaited.other.name });
  return (
    <button
      type="button"
      dir="auto"
      data-sidebar-teammate-wait={awaited.botId}
      aria-label={`${line} · ${label}`}
      title={label}
      onClick={open}
      onKeyDown={keepKeys}
      className="min-w-0 truncate rounded text-left outline-none hover:text-sidebar-ink hover:underline focus-visible:ring-1 focus-visible:ring-accent/60"
    >
      {line}
    </button>
  );
}
