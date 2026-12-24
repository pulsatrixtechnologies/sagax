// The Claude layout's conversation title (interface presets, lot D3b of
// M-20261217-036, #8340; plan section 2.1): "bot / thread" at the top left
// of the header, as Claude names a chat's project, then "…", the
// conversation's own menu (ExportTranscriptMenu), which gains a row for who
// sees the bot: the chat header's share pill, whose window opens under "…".
import { useRef, useState, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import { threadTitleForDisplay } from "@/lib/untitled-thread-title";
import type { Bot, ConfigStatus } from "@/state/store";
import { BotAvatar } from "../Avatar";
import { ChatSharePill, chatShareOffered, chatShareState } from "../bot-profile/ShareBotButton";
import type { ExportTranscriptMenuProps } from "../ExportTranscriptMenu";

/** The thread title gives way first and the bot's name only once the title is
 * down to its ellipsis (#10513): shrinking both in proportion cut a short name
 * to a letter. Flex shrink alone, so a very long name still ends before the
 * header's buttons. */
const CRUMB_NAME = "min-w-0 truncate text-ink-secondary";
const CRUMB_TITLE = "min-w-[3ch] shrink-[9999] truncate text-ink";

/** "…" on the title's line: a bare glyph, as the title's own control. */
export const BREADCRUMB_MENU = "size-7 rounded-md border-transparent bg-transparent text-ink-secondary hover:bg-raised-hover hover:text-ink";

export function BreadcrumbTitle({ bot, config, menu, panelOpen = false, onTogglePanel = null, remoteClient = false }: {
  bot: Bot;
  config: ConfigStatus | null | undefined;
  /** The conversation's menu, with the share row when the viewer may share;
   * none when the header's zone hides it (D-20261127-004). */
  menu?: (share: ExportTranscriptMenuProps["share"]) => ReactNode;
  /** #10229: like the Grok Bot layout's header pill, the name opens or closes
   * the bot panel; null when this window cannot (a remote client has no
   * panel button either), and the name stays a plain text then. */
  panelOpen?: boolean;
  onTogglePanel?: (() => void) | null;
  remoteClient?: boolean;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [sharing, setSharing] = useState(false);
  const title = threadTitleForDisplay((bot.tasks ?? []).find((task) => task.threadId === bot.threadId)?.title?.trim());
  const access = chatShareState(bot);
  const share = menu && chatShareOffered(bot, config) ? { label: access.label, icon: <access.Icon size={16} />, onOpen: () => setSharing(true) } : undefined;
  return (
    <span data-chat-breadcrumb="" className="flex min-w-0 items-center gap-1.5 text-[14.5px]">
      <BotAvatar bot={bot} size={18} />
      {onTogglePanel && !remoteClient ? (
        <button type="button" data-crumb-name="" aria-expanded={panelOpen}
          aria-label={t(panelOpen ? "chat.closePanelAria" : "chat.openPanelAria", { name: bot.name })}
          title={t(panelOpen ? "chat.closePanel" : "chat.openPanel")}
          onClick={onTogglePanel}
          className={CRUMB_NAME}>{bot.name}</button>
      ) : (
        <span data-crumb-name="" className={CRUMB_NAME}>{bot.name}</span>
      )}
      {title && <>
        <span aria-hidden="true" className="shrink-0 text-ink-tertiary">/</span>
        <span data-crumb-title="" className={CRUMB_TITLE}>{title}</span>
      </>}
      {menu && <span ref={anchor} className="shrink-0">{menu(share)}</span>}
      {share && <ChatSharePill bot={bot} config={config} anchor={anchor} open={sharing} onOpenChange={setSharing} />}
    </span>
  );
}
