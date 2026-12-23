// The picture at the start of a bot's sidebar row: its mascot or photo, with
// the live signals on the corner (working, waiting on the person, waiting on
// a teammate, queued) and the sharer's badge. With the personal switch "Hide
// bot avatars in the sidebar" on (src/lib/personalize-preferences.ts, off by
// default), a row that draws text is its name and role only: the picture
// goes, and the same signals, a failed step or an alerting face included,
// sit in a small slot beside the name, always there so every name starts
// at the same place. The collapsed rail (icons density) is the pictures
// alone, so it keeps them.
import { CircleAlert } from "lucide-react";
import type { ComponentProps, CSSProperties } from "react";

import type { BotSharer } from "@/lib/bot-sharer";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { personalizeEntry } from "@/lib/personalize-preferences";
import type { Bot } from "@/state/store";

import { SidebarMascotAvatar } from "../SidebarMascotAvatar";
import { SidebarSharerBadge } from "../SidebarSharerBadge";
import { StatusDot } from "../StatusDot";

const hideAvatars = personalizeEntry("hideSidebarAvatars").choice;

/** Which live signal the row carries; one at a time, in this order. */
export interface BotRowSignals {
  working: boolean;
  waiting: boolean;
  teammateWait: boolean;
  /** The teammate line ("Waiting on Ada"), the dot's name. */
  teammateLabel: string;
  queued: boolean;
  /** The row's own failed-step signal, read from the visible branch
   * (useVisibleMessages) the rest of the row uses, never the face. */
  failed: boolean;
}

type MascotProps = ComponentProps<typeof SidebarMascotAvatar>;

export function SidebarBotRowAvatar({ bot, primary, mascot, size, iconOnly, slotClassName, style, title, dotSize, signals, sharer }: {
  bot: Bot;
  primary: boolean;
  /** The mascot's live state, motion and animation, as the row reads them. */
  mascot: Pick<MascotProps, "state" | "agentState" | "stepFailed" | "motion" | "motionKey" | "animated">;
  size: number;
  iconOnly: boolean;
  slotClassName?: string;
  style?: CSSProperties;
  title?: string;
  dotSize: string;
  signals: BotRowSignals;
  sharer: BotSharer | null | undefined;
}) {
  const hidden = hideAvatars.use() === "on" && !iconOnly;
  const { working, waiting, teammateWait, teammateLabel, queued, failed: failedStep } = signals;
  if (hidden) {
    // the corner's signals, beside the name. A failed step is the visible
    // branch only (signals.failed). An alerting face cannot draw once the
    // picture is hidden, so that expression is the same failure mark.
    const failed = !working && !waiting && !teammateWait && !queued
      && (failedStep || mascot.state === "alerting");
    // in the row, no ring to cut it from a picture: the whole disc shows. A
    // contrast theme drops fills, so there a clear border draws the dot
    const inline = { ringClassName: "border-0 border-transparent forced-colors:border-2", sizeClassName: "size-2" };
    return (
      <span data-sidebar-row-dot="" className="flex w-2.5 shrink-0 items-center justify-center">
        {working && <StatusDot tone="success" testId="working-dot" {...inline} />}
        {waiting && <StatusDot tone="warning" testId="waiting-dot" hollow role="status" label={t("sidebar.preview.waiting")} {...inline} />}
        {teammateWait && <StatusDot tone="accent" testId="teammate-wait-dot" role="status" label={teammateLabel} {...inline} />}
        {!teammateWait && !waiting && !working && queued && <StatusDot tone="queued" testId="queued-dot" role="status" label={t("task.queued")} {...inline} />}
        {failed && (
          <span data-sidebar-step-failed="" title={t("sidebar.stepFailed")} className="grid place-items-center text-warning">
            <CircleAlert size={12} aria-hidden="true" />
            <span className="sr-only">{t("sidebar.stepFailed")}</span>
          </span>
        )}
      </span>
    );
  }
  const corner = "absolute -bottom-0.5 -left-0.5";
  return (
    <span data-sidebar-row-avatar className={cn("relative flex shrink-0", slotClassName)} style={style} title={title}>
      <SidebarMascotAvatar botId={bot.id} bot={bot} primary={primary} primaryRingClassName="ring-sidebar" {...mascot} size={size} />
      {/* status dot (StatusDot, the same one a person's presence wears):
          green while the bot is working, ringed in the row's ground so it
          reads on both a photo and the mascot. Also the only activity
          signal in icons-only density, where the text is hidden. */}
      {working && <StatusDot tone="success" testId="working-dot" className={corner} sizeClassName={dotSize} />}
      {waiting && <StatusDot tone="warning" testId="waiting-dot" hollow role="status" label={t("sidebar.preview.waiting")} className={corner} sizeClassName={dotSize} />}
      {sharer && !primary && <SidebarSharerBadge sharer={sharer} avatarSize={size} />}
      {teammateWait && <StatusDot tone="accent" testId="teammate-wait-dot" role="status" label={teammateLabel} className={corner} sizeClassName={dotSize} />}
      {!teammateWait && !waiting && !working && queued && <StatusDot tone="queued" testId="queued-dot" role="status" label={t("task.queued")} className={corner} sizeClassName={dotSize} />}
    </span>
  );
}
