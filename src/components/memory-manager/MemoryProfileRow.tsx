// Memory in My profile (#6183): one note of the Notes list, the approved mock-up's row (version 12). A tick box, the
// title (a pin before it when pinned) over one grey line (the tier's swatch, the folder, then a line of the text),
// then the tags, the linked notes, who changed it and when, and the row's "⋯". One click on the title opens the
// note's page (D-20261202-022): there is no side preview. A proposal the viewer may decide shows "To review" with
// Deny and Approve in place of the "⋯"; an archived or deleted note shows Restore. Under 560px of column the right
// group moves under the title, as every profile row does.
import { useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { Archive, ArrowUpRight, BookOpen, Check, FolderInput, GripVertical, Link2, Network, Pencil, Pin, PinOff, RotateCcw, Trash2, X } from "lucide-react";

import { CIRCLE_LABEL_BUTTON } from "@/lib/circle-button";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { PageRow } from "@/lib/memory-page";
import { AnchoredMenu, useAnchoredDismiss } from "../AnchoredMenu";
import { PAGE_PRIMARY_SMALL_BUTTON, PageMenuItem, PageMenuSeparator, RowMenu } from "../content-page";
import { MENU_FIT_ROW, MENU_SURFACE } from "../menu-look";
import { excerptLabel, fullDate, relLabel, Swatch, TagChip } from "./memory-ui";

/** A quiet pill beside the filled one (Deny beside Approve, Restore, the bulk bar's actions). */
export const MEMORY_QUIET_BUTTON = cn(CIRCLE_LABEL_BUTTON, "h-7 gap-1 px-3 font-normal disabled:opacity-50");

export interface CollectionChoice {
  id: string;
  title: string;
}

/** The collections a note can join, as rows of a menu under their grey label. */
export function CollectionItems({ collections, onPick }: { collections: CollectionChoice[]; onPick: (id: string) => void }) {
  return (
    <div role="group" aria-label={t("memoryManager.collections.add")} className="contents" data-memory-collection-choices="">
      <p className="px-2 pb-1 pt-2 text-[12px] leading-4 text-ink-tertiary">{t("memoryManager.collections.add")}</p>
      {collections.map((collection) => (
        <PageMenuItem key={collection.id} icon={BookOpen} onClick={() => onPick(collection.id)}><span className="min-w-0 truncate">{collection.title}</span></PageMenuItem>
      ))}
    </div>
  );
}

/** "Add to collection" as a pill with its menu (the bulk bar): the menu is drawn over the page, never clipped by the card. */
export function CollectionPicker({ collections, onPick, className, ...rest }: { collections: CollectionChoice[]; onPick: (id: string) => void; className: string } & { [key: `data-${string}`]: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useAnchoredDismiss(open, root, menu, close);
  return (
    <div ref={root} className="relative">
      <button type="button" {...rest} aria-haspopup="menu" aria-expanded={open} className={className} onClick={() => setOpen((value) => !value)}>
        <BookOpen size={14} aria-hidden="true" />{t("memoryManager.collections.add")}
      </button>
      {open && (
        <AnchoredMenu anchor={root} menuRef={menu} role="menu" aria-label={t("memoryManager.collections.add")} className={cn(MENU_SURFACE, MENU_FIT_ROW)}>
          {collections.map((collection) => (
            <PageMenuItem key={collection.id} icon={BookOpen} onClick={() => { close(); onPick(collection.id); }}><span className="min-w-0 truncate">{collection.title}</span></PageMenuItem>
          ))}
        </AnchoredMenu>
      )}
    </div>
  );
}

export interface MemoryRowActions {
  onOpen: () => void;
  onEdit?: () => void;
  onPin?: () => void;
  onMove?: () => void;
  onCollect?: (collection: string) => void;
  onShowOnMap?: () => void;
  onDelete?: () => void;
  onRestore?: () => void;
  onDecide?: (decision: "approve" | "deny") => void;
}

export function MemoryProfileRow({ entry, place, color, pinned, picked, selectable, busy, reorder, dragging, dropTarget, dragProps, collections, now, onToggle, actions }: {
  entry: PageRow;
  /** Where the note lives, as the row says it: its folder, else its tier. */
  place: string;
  /** The tier's swatch. */
  color: string;
  pinned: boolean;
  picked: boolean;
  selectable: boolean;
  busy: boolean;
  /** Manual order of a folder: the row shows its grip. */
  reorder: boolean;
  dragging: boolean;
  dropTarget: boolean;
  dragProps: HTMLAttributes<HTMLDivElement>;
  collections: CollectionChoice[];
  now: number;
  onToggle: () => void;
  actions: MemoryRowActions;
}) {
  const row = entry.row;
  const title = row.title || row.id;
  const when = relLabel(row.updatedAt, now);
  const tags = row.tags ?? [];
  const sub = [place, row.excerpt ? excerptLabel(row.excerpt) : ""].filter(Boolean).join(" · ");
  const text: ReactNode = (
    <>
      <span className="flex min-w-0 items-center gap-1.5">
        {reorder && <GripVertical size={14} className="shrink-0 cursor-grab text-ink-tertiary" aria-hidden="true" />}
        {pinned && <Pin size={13} className="shrink-0 text-ink-secondary" role="img" aria-label={t("memoryManager.nav.pinned")} data-memory-row-pinned="" />}
        <span className={cn("truncate text-[14px] font-medium leading-5", row.archived ? "text-ink-secondary" : "text-ink group-hover/row:underline")}>{title}</span>
      </span>
      {sub && (
        <span className="flex min-w-0 items-center gap-1.5 text-[13.5px] leading-5 text-ink-secondary">
          <Swatch color={color} />
          <span className="truncate">{sub}</span>
        </span>
      )}
    </>
  );
  // a proposal is opened, approved or denied, nothing else: no "⋯" on it
  const menu = row.status !== "proposed" && !row.archived;
  return (
    <div
      role="listitem"
      {...dragProps}
      data-memory-note-row={row.id}
      data-memory-row-key={entry.key}
      className={cn("flex min-h-[56px] items-center gap-3 px-4 py-3 @max-[560px]/profile:flex-wrap", picked && "bg-accent/10", dropTarget && "shadow-[inset_0_2px_0_var(--color-accent)]", dragging && "opacity-50")}
    >
      {selectable
        ? <input type="checkbox" checked={picked} onChange={onToggle} className="size-4 shrink-0" aria-label={t("memoryManager.selectNote", { title })} data-memory-row-pick="" />
        : row.archived
          ? <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-ink/[0.06] text-ink-secondary" aria-hidden="true"><Archive size={16} /></span>
          : <span className="w-4 shrink-0" />}
      {row.archived
        ? <div className="flex min-w-0 flex-1 flex-col">{text}</div>
        : <button type="button" onClick={actions.onOpen} className="group/row flex min-w-0 flex-1 flex-col rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60" data-memory-row-open="">{text}</button>}
      <div className={cn("flex max-w-[60%] shrink-0 flex-wrap items-center justify-end gap-x-2.5 gap-y-1.5 text-[14px] leading-5 text-ink-secondary @max-[560px]/profile:order-3 @max-[560px]/profile:w-full @max-[560px]/profile:max-w-none @max-[560px]/profile:justify-start", selectable || !row.archived ? "@max-[560px]/profile:pl-7" : "@max-[560px]/profile:pl-11")} data-memory-row-meta="">
        {row.status === "proposed" && <TagChip onCard>{t("memoryManager.proposed")}</TagChip>}
        {tags.length > 0 && (
          <span className="inline-flex flex-wrap items-center gap-1" data-memory-row-tags="">
            {tags.slice(0, 4).map((tag) => <TagChip key={tag} onCard>{tag}</TagChip>)}
            {tags.length > 4 && <span className="text-[12px]">+{tags.length - 4}</span>}
          </span>
        )}
        {row.links ? (
          <span className="inline-flex items-center gap-0.5 text-[13px]" title={t("memoryManager.linksCount", { n: row.links })} data-memory-row-links="">
            <Link2 size={12} aria-hidden="true" />{row.links}
          </span>
        ) : null}
        {row.archived && <TagChip onCard>{t("memoryManager.archivedChip")}</TagChip>}
        {(row.author || when) && <span className="whitespace-nowrap" title={row.updatedAt ? fullDate(row.updatedAt) : undefined} data-memory-row-who="">{[row.author, when].filter(Boolean).join(" · ")}</span>}
        {actions.onDecide && (
          // the two answers stay side by side when the group wraps
          <span className="inline-flex shrink-0 items-center gap-2">
            <button type="button" className={MEMORY_QUIET_BUTTON} disabled={busy} onClick={() => actions.onDecide?.("deny")} aria-label={t("memoryManager.reviewDenyNote", { title: row.title })} data-memory-row-deny="">
              <X size={13} aria-hidden="true" />{t("memoryManager.reviewDeny")}
            </button>
            <button type="button" className={PAGE_PRIMARY_SMALL_BUTTON} disabled={busy} onClick={() => actions.onDecide?.("approve")} aria-label={t("memoryManager.reviewApproveNote", { title: row.title })} data-memory-row-approve="">
              <Check size={13} aria-hidden="true" />{t("memoryManager.reviewApprove")}
            </button>
          </span>
        )}
        {actions.onRestore && (
          <button type="button" className={MEMORY_QUIET_BUTTON} disabled={busy} onClick={actions.onRestore} data-memory-row-restore="">
            <RotateCcw size={13} aria-hidden="true" />{t("memoryManager.restore")}
          </button>
        )}
      </div>
      {menu && (
        <div className="flex shrink-0 items-center @max-[560px]/profile:order-2">
          <RowMenu kind="memory-row" menu={{
            name: title,
            items: (close) => {
              const run = (action: (() => void) | undefined) => () => { close(); action?.(); };
              return (
                <>
                  <PageMenuItem icon={ArrowUpRight} onClick={run(actions.onOpen)} data-memory-row-menu="open">{t("memoryManager.profile.open")}</PageMenuItem>
                  {actions.onEdit && <PageMenuItem icon={Pencil} onClick={run(actions.onEdit)} data-memory-row-menu="edit">{t("memoryManager.edit")}</PageMenuItem>}
                  {actions.onPin && <PageMenuItem icon={pinned ? PinOff : Pin} onClick={run(actions.onPin)} data-memory-row-menu="pin">{pinned ? t("memoryManager.unpin") : t("memoryManager.pin")}</PageMenuItem>}
                  {actions.onMove && <PageMenuItem icon={FolderInput} onClick={run(actions.onMove)} data-memory-row-menu="move">{t("memoryManager.move")}</PageMenuItem>}
                  {actions.onShowOnMap && <PageMenuItem icon={Network} onClick={run(actions.onShowOnMap)} data-memory-row-menu="map">{t("memoryManager.profile.showOnMap")}</PageMenuItem>}
                  {actions.onCollect && collections.length > 0 && <CollectionItems collections={collections} onPick={(id) => { close(); actions.onCollect?.(id); }} />}
                  {actions.onDelete && (
                    <>
                      <PageMenuSeparator />
                      <PageMenuItem icon={Trash2} danger onClick={run(actions.onDelete)} data-memory-row-menu="delete">{t("memoryManager.delete")}</PageMenuItem>
                    </>
                  )}
                </>
              );
            },
          }} />
        </div>
      )}
    </div>
  );
}
