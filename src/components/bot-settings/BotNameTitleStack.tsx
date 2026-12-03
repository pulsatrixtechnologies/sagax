// The bot's name and its title (label): stacked on two lines in the docked
// panel head (M-20261130-140 / #5985), large name then smaller secondary
// title, under the avatar that overlaps the banner: centred, or on the left
// edge when the person chose a left-aligned head
// (src/lib/bot-panel-head-align.ts, D-20261203-018). The oneLine
// form keeps "Name · Title" for callers that still want the chat pill's
// joined line (#4151). Both stay editable where they show: a hover or focus
// shows the pencil, a click opens the field; nothing is highlighted at rest.
import type { MouseEvent } from "react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { BOT_PROFILE_LIMITS } from "../../../shared/bot-profile";
import { PillName, pillNameTooltip } from "../BotHeaderPill";
import { InlineEditableText } from "./InlineEditableText";
import { splitBotNameTitle } from "./bot-name-title";

export function BotNameTitleStack({
  name,
  title,
  onSaveName,
  onSaveTitle,
  renameRequest = 0,
  onContextMenu,
  oneLine = false,
  align = "center",
  className,
}: {
  name: string;
  title?: string;
  onSaveName?: (name: string) => void;
  onSaveTitle?: (title: string) => void;
  renameRequest?: number;
  onContextMenu?: (event: MouseEvent) => void;
  /** The bot panel's head: "Name · Title" on one line (#4151). */
  oneLine?: boolean;
  /** The stacked form's alignment: centred (the default) or on the left edge. */
  align?: "center" | "left";
  className?: string;
}) {
  // a name stored with its title glued on shows on two lines too
  const shown = splitBotNameTitle(name, title);
  const shownTitle = shown.title;
  // saving one line of a glued name writes both fields back apart
  const saveName = onSaveName && ((next: string) => {
    onSaveName(next);
    if (shown.merged && !title?.trim()) onSaveTitle?.(shown.title);
  });
  const saveTitle = onSaveTitle && ((next: string) => {
    onSaveTitle(next);
    if (shown.merged) onSaveName?.(shown.name);
  });
  if (oneLine) {
    const tooltip = pillNameTooltip(shown.name, shownTitle);
    return (
      <div data-bot-name-title="" data-bot-name-line="" className={cn("flex w-full min-w-0 max-w-full justify-center", className)} onContextMenu={onContextMenu}>
        <PillName
          name={shown.name}
          label={shownTitle}
          className="max-w-full justify-center text-center text-[17px] font-medium leading-6 text-ink"
          nameSlot={<InlineEditableText id="bot-settings-title" value={shown.name} required maxLength={BOT_PROFILE_LIMITS.name} ariaLabel={t("botPanel.name.edit")} onSave={saveName} editRequest={renameRequest} tooltip={tooltip} className="min-w-0 shrink gap-0 px-0.5 py-0" />}
          labelSlot={shownTitle ? <InlineEditableText value={shownTitle} maxLength={BOT_PROFILE_LIMITS.title} placeholder={t("botPanel.label.add")} ariaLabel={t("botPanel.label.edit")} onSave={saveTitle} tooltip={tooltip} className="min-w-0 shrink gap-0 px-0.5 py-0" /> : undefined}
        />
      </div>
    );
  }
  return (
    <div
      data-bot-name-title=""
      data-bot-name-align={align}
      className={cn("mt-5 flex w-full min-w-0 max-w-full flex-col", align === "left" ? "items-start text-left" : "items-center text-center", className)}
      // the bot's menu on the name too, as on the mascot
      onContextMenu={onContextMenu}
    >
      <InlineEditableText
        id="bot-settings-title"
        value={shown.name}
        required
        maxLength={BOT_PROFILE_LIMITS.name}
        ariaLabel={t("botPanel.name.edit")}
        onSave={saveName}
        editRequest={renameRequest}
        className="min-w-0 shrink gap-0 px-0.5 text-[22px] font-medium leading-7 text-ink"
      />
      {shownTitle && (
        <div data-bot-title-line="" className={cn("mt-0.5 flex min-w-0 max-w-full", align === "left" ? "justify-start" : "justify-center")}>
          <InlineEditableText
            value={shownTitle}
            maxLength={BOT_PROFILE_LIMITS.title}
            placeholder={t("botPanel.label.add")}
            ariaLabel={t("botPanel.label.edit")}
            onSave={saveTitle}
            className="min-w-0 shrink gap-0 px-0.5 text-[12.5px] font-normal leading-4 text-ink-secondary"
          />
        </div>
      )}
    </div>
  );
}
