import type { RefObject } from "react";
import { FileText, Users } from "lucide-react";
import { t } from "@/lib/i18n";
import type { ReactElement } from "react";
import { cn } from "@/lib/cn";
import { mentionRowDescription } from "@/lib/mentions";
import { normalizeState } from "@/lib/mascot";
import { BotAvatar } from "../Avatar";
import { ComposerMenuRow } from "../ComposerMenuRow";
import { COMPOSER_LIST_RISE_CLASS, MENU_BOX } from "../menu-look";
import type { MentionChoice } from "./types";

/** The team row's icon: the group icon, the same the @all row uses. */
function teamIcon(): ReactElement {
  return <span className="flex size-6 items-center justify-center rounded-full bg-raised text-ink-secondary">
    <Users size={14} aria-hidden="true" />
  </span>;
}

export function ComposerMentionMenu({
  listRef,
  className,
  exitProps,
  candidates,
  documentTopicLimit,
  highlight,
  roomPeopleCount,
  mentionEveryoneCount,
  onPick,
  onHighlight,
}: {
  listRef: RefObject<HTMLDivElement | null>;
  className?: string;
  exitProps?: { inert?: boolean; "aria-hidden"?: boolean };
  candidates: MentionChoice[];
  documentTopicLimit?: number;
  highlight: number;
  roomPeopleCount: number;
  mentionEveryoneCount: number;
  onPick: (peer: MentionChoice) => void;
  onHighlight: (index: number) => void;
}) {
  return (
    <div
      className={cn("absolute bottom-full start-2 z-20 w-72 max-w-[calc(100%-1rem)] overflow-hidden", COMPOSER_LIST_RISE_CLASS, MENU_BOX, className)} {...exitProps}
    >
      {documentTopicLimit && (
        <div role="status" className="px-3 py-2 text-xs text-ink-secondary">
          {t("composer.mention.documentScope", { count: documentTopicLimit })}
        </div>
      )}
      <div
        ref={listRef}
        role="listbox"
        aria-label={t("composer.mention.aria")}
        className="max-h-72 overflow-x-hidden overflow-y-auto overscroll-contain"
      >
        {candidates.map((peer, i) => {
          const description = peer.documentId ? peer.documentTopic : mentionRowDescription(peer.app
            ? { kind: "app" }
            : peer.bot
              ? { kind: "bot", title: peer.bot.title }
              : peer.person
                ? { kind: "person" }
                : peer.all
                  ? { kind: "all", count: roomPeopleCount }
                  : peer.team
                    ? { kind: "team", count: peer.team.count }
                    : { kind: "everyone", count: mentionEveryoneCount });
          return (
            <ComposerMenuRow
              key={peer.id}
              id={`composer-mention-${peer.id}`}
              data-mention-index={i}
              role="option"
              aria-selected={i === highlight}
              onClick={() => onPick(peer)}
              onMouseEnter={() => onHighlight(i)}
              selected={i === highlight}
              icon={peer.documentId ? <FileText size={16} aria-hidden="true" /> : peer.team ? teamIcon() : peer.app ? (
                <span className="flex size-6 items-center justify-center rounded-full bg-raised text-[11px] font-semibold text-ink-secondary">@</span>
              ) : peer.bot ? (
                <BotAvatar
                  bot={peer.bot}
                  state={normalizeState(peer.bot.mascotExpression) ?? "happy"}
                  size={24}
                />
              ) : peer.person?.avatarUrl ? (
                <img src={peer.person.avatarUrl} alt="" className="size-6 rounded-full object-cover" />
              ) : (
                <span className="flex size-6 items-center justify-center rounded-full bg-raised text-ink-secondary">
                  <Users size={14} aria-hidden="true" />
                </span>
              )}
              name={peer.name}
              description={description || undefined}
              kind={peer.documentId ? t("botPanel.library.kind.document") : peer.app ? t("composer.mention.app") : peer.bot ? t("composer.mention.agent") : peer.person ? t("composer.mention.person") : t("composer.mention.channel")}
            />
          );
        })}
      </div>
    </div>
  );
}
