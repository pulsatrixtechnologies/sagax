// The bot's name and its title (label): on ONE line "Name · Title" in the docked
// panel head (M-20261204-025 / #6318, replacing the two lines of M-20261130-140),
// the title in the secondary colour at the name's size, under the avatar that overlaps the banner: centred, or on the left
// edge when the person chose a left-aligned head
// (src/lib/bot-panel-head-align.ts, D-20261203-018). The oneLine
// form keeps "Name · Title" for callers that still want the chat pill's
// joined line (#4151). Both stay editable where they show: a hover or focus
// shows the pencil, a click opens the field; nothing is highlighted at rest.
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";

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
    <NameTitleRow
      align={align}
      className={className}
      onContextMenu={onContextMenu}
      name={(
        <InlineEditableText
          id="bot-settings-title"
          value={shown.name}
          required
          maxLength={BOT_PROFILE_LIMITS.name}
          ariaLabel={t("botPanel.name.edit")}
          onSave={saveName}
          editRequest={renameRequest}
          className={HEAD_NAME_TEXT}
        />
      )}
      title={shownTitle ? (
        <InlineEditableText
          value={shownTitle}
          maxLength={BOT_PROFILE_LIMITS.title}
          placeholder={t("botPanel.label.add")}
          ariaLabel={t("botPanel.label.edit")}
          onSave={saveTitle}
          className={HEAD_TITLE_TEXT}
        />
      ) : null}
    />
  );
}

/** The head's name at the panel's measure (22px). */
export const HEAD_NAME_TEXT = "min-w-0 shrink gap-0 px-0.5 text-[22px] font-medium leading-7 text-ink";
/** The head's title (a bot's) or label (a person's) after the dot, in the secondary colour at the name's size. */
export const HEAD_TITLE_TEXT = "min-w-0 shrink gap-0 px-0.5 text-[22px] font-normal leading-7 text-ink-secondary";

/** Whether "Name · Title" is wider than the row. It is measured on a hidden copy of the two texts, so the
 * answer does not depend on how the row is drawn now (which would make it flip back and forth). */
function useTooWide(row: RefObject<HTMLElement | null>, copy: RefObject<HTMLElement | null>): boolean {
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const line = row.current;
    const measured = copy.current;
    if (!line || !measured) return;
    const check = () => {
      measured.dataset.text = line.textContent?.replace("·", " · ") ?? "";
      setWide(measured.offsetWidth > line.clientWidth);
    };
    check();
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    resize?.observe(line);
    const edits = typeof MutationObserver === "undefined" ? null : new MutationObserver(check);
    edits?.observe(line, { subtree: true, childList: true, characterData: true });
    return () => {
      resize?.disconnect();
      edits?.disconnect();
    };
  }, [row, copy]);
  return wide;
}

/** The stacked head's one line "Name · Title" (M-20261204-025, #6318), aligned as the head: the bot panel's
 * (BotNameTitleStack) and a person's panel (PersonPanel, M-20261207-002) draw it. No title, no dot. When the two
 * do not fit on one line (#10218), the name stays whole (it wraps if it has to) and the title goes under it on
 * one line, without the dot. */
export function NameTitleRow({ name, title, align = "center", className, onContextMenu }: {
  name: ReactNode;
  title?: ReactNode;
  align?: "center" | "left";
  className?: string;
  onContextMenu?: (event: MouseEvent) => void;
}) {
  const row = useRef<HTMLDivElement | null>(null);
  const copy = useRef<HTMLSpanElement | null>(null);
  const stacked = useTooWide(row, copy);
  return (
    <div
      data-bot-name-title=""
      data-bot-name-align={align}
      className={cn("mt-5 flex w-full min-w-0 max-w-full flex-col", align === "left" ? "items-start text-left" : "items-center text-center", className)}
      // the bot's menu on the name too, as on the mascot
      onContextMenu={onContextMenu}
    >
      {/* One line "Name · Title" at the name's size (M-20261204-025, #6318):
          the title in the secondary colour after a dot; no title, no dot. */}
      <div
        ref={row}
        data-bot-name-row=""
        data-stacked={stacked || undefined}
        className={cn("flex w-full min-w-0 max-w-full flex-wrap items-baseline data-[stacked]:[&>:first-child_.truncate]:whitespace-normal data-[stacked]:[&>:first-child_.truncate]:[overflow-wrap:anywhere]", align === "left" ? "justify-start" : "justify-center")}
      >
        <span className="flex min-w-0 max-w-full shrink items-baseline">
          {name}
          {title && !stacked && <span data-bot-name-separator="" aria-hidden="true" className="shrink-0 px-1 text-[22px] font-normal leading-7 text-ink-secondary">·</span>}
        </span>
        {title && (
          <div data-bot-title-line="" className={cn("flex min-w-0 max-w-full", stacked && "basis-full", align === "left" ? "justify-start" : "justify-center")}>
            {title}
          </div>
        )}
      </div>
      <span aria-hidden="true" className="pointer-events-none invisible absolute size-0 overflow-hidden">
        <span ref={copy} data-bot-name-measure="" className="block w-max whitespace-nowrap text-[22px] font-medium leading-7 before:content-[attr(data-text)]" />
      </span>
    </div>
  );
}
