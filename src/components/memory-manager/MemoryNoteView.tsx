// Tools > Memory: one note, the Perspicax console's preview as a page
// (note-preview.tsx, 2026-11-02): "← Memory", the title, "tier / folder ·
// changed <when> by <who>", the tier and tag chips, the body in a card (a
// JSON body or block folds as a tree), then PROPERTIES, LINKS and
// BACKLINKS. The note's bar heads it, inside the content (JC 2026-11-03: the
// note takes the page's place, never over the right rail): "‹ Memory" on the
// left, More (pin, move, delete), Neighbourhood (the note on the map) and
// Edit on the right. Edit keeps the page: the
// title, the tags and the Markdown editor in place of the body.
import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, MoreHorizontal, Network, Pencil, Pin, PinOff, FolderInput, Trash2, X } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { splitJsonFences, type MemoryNoteDetail } from "@/lib/memory-manager";
import type { JournalFacts, PageLink, PageRow, PageTier } from "@/lib/memory-page";
import { ChatMarkdown } from "../ChatMarkdown";
import { MarkdownEditor } from "../markdown/MarkdownEditor";
import { MemoryJsonTree } from "./MemoryJsonTree";
import { noteFacts, NoteLinkList, useNoteDraft, type NoteSave } from "./memory-note-parts";
import { FIELD, GHOST_BUTTON, OUTLINE_BUTTON, PRIMARY_BUTTON, SECTION_LABEL, Swatch, TagChip } from "./memory-ui";
import { MENU_ROW, MENU_ROW_DANGER, MENU_SURFACE, MenuDivider, MENU_FIT_ROW } from "@/components/menu-look";

/** [[Title]] and [[Title|alias]] read as their words (LINKS and BACKLINKS list the notes). */
function plainWikiLinks(text: string): string {
  return text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target: string, alias?: string) => `**${(alias ?? target).trim()}**`);
}

export function ReadBody({ body, bodyKind }: { body: string; bodyKind: "markdown" | "json" }) {
  if (bodyKind === "json") return <MemoryJsonTree source={body} />;
  return (
    <div className="space-y-3 text-[14px] leading-relaxed text-ink" data-memory-read-body="">
      {splitJsonFences(body).map((part, index) => (
        part.kind === "json"
          ? <MemoryJsonTree key={index} source={part.value} />
          : part.value.trim() ? <ChatMarkdown key={index} text={plainWikiLinks(part.value)} inert /> : null
      ))}
    </div>
  );
}

export type { NoteSave } from "./memory-note-parts";

export function MemoryNoteView({
  entry,
  detail,
  tier,
  facts,
  linksOut,
  backlinks,
  pinned,
  startEditing,
  busy,
  onBack,
  onPin,
  onSave,
  onDelete,
  onMove,
  onApprove,
  onDeny,
  onNeighbourhood,
  onOpenLink,
  linkColor,
  variant = "page",
  onEditPage,
}: {
  entry: PageRow;
  detail: MemoryNoteDetail;
  tier: PageTier | undefined;
  /** A bot note's journal: created, last writer, versions. */
  facts?: JournalFacts;
  linksOut: PageLink[];
  backlinks: PageLink[];
  pinned: boolean;
  startEditing?: boolean;
  busy: boolean;
  onBack: () => void;
  onPin: () => void;
  /** Resolves true once saved (the page leaves edit mode). */
  onSave: (next: NoteSave) => Promise<boolean>;
  onDelete?: () => void;
  onMove?: () => void;
  /** A proposal "To review" the viewer may decide (#3106): Approve and Deny. */
  onApprove?: () => void;
  onDeny?: () => void;
  onNeighbourhood: () => void;
  onOpenLink: (key: string) => void;
  /** The swatch of the tier a linked note lives in. */
  linkColor: (key: string) => string | undefined;
  /** "panel": the console's preview (a click on a row): Edit opens the
   * note's page in edit mode (`onEditPage`). Both have "‹ Memory". */
  variant?: "page" | "panel";
  onEditPage?: () => void;
}) {
  const panel = variant === "panel";
  const { editing, setEditing, draft, setDraft, draftTitle, setDraftTitle, draftTags, setDraftTags, save, cancel } = useNoteDraft(detail, onSave, startEditing);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!moreOpen) return;
    const close = (event: PointerEvent) => { if (!moreRef.current?.contains(event.target as Node)) setMoreOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [moreOpen]);

  const { isPx, line, props } = noteFacts({ entry, detail, tier, facts });
  const linkList = (links: PageLink[], data: `data-${string}`) => <NoteLinkList links={links} data={data} onOpenLink={onOpenLink} linkColor={linkColor} />;

  return (
    <article className={"relative flex w-full min-w-0 flex-col gap-4 pb-6"} {...(panel ? { "data-memory-preview": "" } : { "data-memory-note": "" })} data-memory-note-key={entry.key}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2" data-memory-note-bar="">
        <button type="button" className="inline-flex items-center gap-1 rounded-md text-[13px] text-ink-secondary hover:text-ink" onClick={onBack} data-memory-note-back="">
          <ChevronLeft size={15} aria-hidden="true" />{t("memoryManager.title")}
        </button>
        <div className="relative flex shrink-0 items-center gap-1.5" data-memory-note-toolbar="">
          {editing ? (
            <>
              <button type="button" className={GHOST_BUTTON} onClick={cancel}>{t("common.cancel")}</button>
              <button type="button" className={PRIMARY_BUTTON} disabled={busy} onClick={() => void save()} data-memory-note-save="">{t("common.save")}</button>
            </>
          ) : (
            <>
              <div ref={moreRef} className="relative">
                <button type="button" className={GHOST_BUTTON} aria-expanded={moreOpen} onClick={() => setMoreOpen((open) => !open)} data-memory-note-more="">
                  <MoreHorizontal size={16} aria-hidden="true" />{t("memoryManager.note.more")}
                </button>
                {moreOpen && (
                  <div role="menu" className={cn(MENU_SURFACE, MENU_FIT_ROW, "absolute right-0 top-full z-30 mt-2")}>
                    <button type="button" role="menuitem" className={MENU_ROW} onClick={() => { setMoreOpen(false); onPin(); }} data-memory-note-pin="">
                      {pinned ? <PinOff size={14} aria-hidden="true" /> : <Pin size={14} aria-hidden="true" />}{pinned ? t("memoryManager.unpin") : t("memoryManager.pin")}
                    </button>
                    {onMove && (
                      <button type="button" role="menuitem" className={MENU_ROW} onClick={() => { setMoreOpen(false); onMove(); }} data-memory-note-move="">
                        <FolderInput size={14} aria-hidden="true" />{t("memoryManager.move")}
                      </button>
                    )}
                    {onDelete && (
                      <>
                        <MenuDivider />
                        <button type="button" role="menuitem" className={MENU_ROW_DANGER} onClick={() => { setMoreOpen(false); onDelete(); }} data-memory-note-delete="">
                          <Trash2 size={14} aria-hidden="true" />{t("memoryManager.delete")}
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
              {onDeny && (
                <button type="button" className={OUTLINE_BUTTON} disabled={busy} onClick={onDeny} data-memory-note-deny="">
                  <X size={14} aria-hidden="true" />{t("memoryManager.reviewDeny")}
                </button>
              )}
              {onApprove && (
                <button type="button" className={PRIMARY_BUTTON} disabled={busy} onClick={onApprove} data-memory-note-approve="">
                  <Check size={14} aria-hidden="true" />{t("memoryManager.reviewApprove")}
                </button>
              )}
              <button type="button" className={OUTLINE_BUTTON} onClick={onNeighbourhood} data-memory-note-neighbourhood="">
                <Network size={14} aria-hidden="true" />{t("memoryManager.note.neighbourhood")}
              </button>
              {detail.mayEdit && (
                <button type="button" className={PRIMARY_BUTTON} onClick={() => (panel && onEditPage ? onEditPage() : setEditing(true))} data-memory-note-edit="">
                  <Pencil size={14} aria-hidden="true" />{t("memoryManager.edit")}
                </button>
              )}
            </>
          )}
        </div>
      </div>
      <header className="min-w-0">
        {editing ? (
          <input value={draftTitle} onChange={(event) => setDraftTitle(event.target.value)} className={cn(FIELD, "text-[20px] font-semibold")} aria-label={t("memoryManager.titleField")} data-memory-rename="" />
        ) : (
          <h2 className="break-words text-[22px] font-semibold leading-[1.3] text-ink">{detail.title}</h2>
        )}
        <p className="mt-1 text-[13px] text-ink-secondary" data-memory-note-line="">{line}</p>
      </header>
      <div className="flex flex-wrap items-center gap-1.5">
        {tier && <span className="inline-flex items-center gap-1.5 rounded-full bg-raised px-2 py-px text-[11px] font-medium text-ink"><Swatch color={tier.color} />{tier.name}</span>}
        {editing && isPx ? (
          <input value={draftTags} onChange={(event) => setDraftTags(event.target.value)} placeholder={t("memoryManager.tagsHint")} aria-label={t("memoryManager.tags")} className={cn(FIELD, "h-7 max-w-md py-0 text-[12.5px]")} data-memory-tags="" />
        ) : detail.tags.map((tag) => <TagChip key={tag}>{tag}</TagChip>)}
      </div>

      <div className="min-w-0 rounded-xl border border-hairline/50 bg-panel p-5" data-memory-note-body="">
        {editing
          ? <MarkdownEditor value={draft} onChange={setDraft} minHeight={320} showCount={false} dataField="memory-manager-note" ariaLabel={t("memoryManager.editorLabel")} />
          : detail.sealed ? <p className="text-[13px] text-ink-secondary">{t("memoryManager.note.sealed")}</p> : <ReadBody body={detail.body} bodyKind={detail.bodyKind} />}
      </div>

      <section>
        <h3 className={cn(SECTION_LABEL, "mb-2")}>{t("memoryManager.note.properties")}</h3>
        <dl className="grid grid-cols-[140px_minmax(0,1fr)] gap-x-4 gap-y-2 text-[13px]" data-memory-note-props="">
          {props.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-ink-secondary">{label}</dt>
              <dd className="min-w-0 text-ink">{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {linksOut.length > 0 && (
        <section>
          <h3 className={cn(SECTION_LABEL, "mb-2 flex items-center gap-2")}>{t("memoryManager.note.links")}<span className="tabular-nums">{linksOut.length}</span></h3>
          {linkList(linksOut, "data-memory-note-links")}
        </section>
      )}
      <section>
        <h3 className={cn(SECTION_LABEL, "mb-2 flex items-center gap-2")}>{t("memoryManager.note.backlinks")}<span className="tabular-nums">{backlinks.length}</span></h3>
        {backlinks.length ? linkList(backlinks, "data-memory-note-backlinks") : <p className="text-[13px] text-ink-secondary">{t("memoryManager.note.noBacklinks")}</p>}
      </section>

    </article>
  );
}
