// Memory in My profile (#6183): one note's page, the approved mock-up's (version 12, view `memory-note`). One click
// on a row opens it (D-20261202-022); the frame's back goes to the notes. The title row carries the note's title, a
// grey line (where it is, when and by whom it changed, how an edit is kept) and ONE primary action: Edit, or Approve
// when the note is a proposal the viewer may decide. The toolbar shows the tier, the tags and "Pinned", and the
// round "⋯" holds the rest: Pin, Move, Add to collection, Neighbourhood on the map, Deny, Delete. Then the text in a
// card beside the Properties, the Links and the Backlinks (under the text below 700px of column). Edit keeps the
// page: the title, the tags and the Markdown editor in the text's place, with Save as the primary and Cancel.
// Everything the side preview offered is here.
import { useImperativeHandle, useRef, type KeyboardEvent, type Ref } from "react";
import { Check, FileText, FolderInput, Network, Pencil, Pin, PinOff, Trash2, X } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { MemoryNoteDetail } from "@/lib/memory-manager";
import { canDecideRow, type PageLink, type PageRow } from "@/lib/memory-page";
import { PAGE_PRIMARY_BUTTON, PageBody, PageHeader, PageMenu, PageMenuItem, PageMenuSeparator, PageSection, useDismissMenus } from "../content-page";
import { MarkdownEditor } from "../markdown/MarkdownEditor";
import { PROFILE_CARD_ROWS } from "../profile-card";
import { ReadBody } from "./MemoryNoteView";
import { CollectionItems, MEMORY_QUIET_BUTTON } from "./MemoryProfileRow";
import { teamPublishable } from "./memory-manager-helpers";
import { noteFacts, NoteLinkList, useNoteDraft } from "./memory-note-parts";
import { FIELD, MemoryNotices, Swatch, TagChip } from "./memory-ui";
import type { MemoryManagerState } from "./useMemoryManagerState";

const FIELD_LABEL = "mb-1.5 block text-[12px] font-medium text-ink-secondary";

export function MemoryProfileNote({ memory, entry, detail, startEditing, backFromEdit }: {
  memory: MemoryManagerState;
  entry: PageRow;
  detail: MemoryNoteDetail;
  startEditing?: boolean;
  backFromEdit: Ref<() => boolean>;
}) {
  const {
    noteTier: tier, noteLinks, factsByBot, pins, busy, collections, pxTiers, tierByKey, rowByKey, error, notice, setNotice,
    saveNote, togglePin, startMove, collect, deleteKeys, decideKeys, openKey, setMapFocus, setView,
  } = memory;
  const facts = entry.source.kind === "bot" && entry.row.path ? factsByBot[entry.source.botId ?? ""]?.get(entry.row.path) : undefined;
  const { isPx, line, props } = noteFacts({ entry, detail, tier, facts, modeInLine: true });
  const { editing, setEditing, draft, setDraft, draftTitle, setDraftTitle, draftTags, setDraftTags, save, cancel } = useNoteDraft(detail, saveNote, startEditing);
  const menuRef = useRef<HTMLDetailsElement>(null);
  useDismissMenus([menuRef]);
  const run = (action: () => void) => () => { menuRef.current?.removeAttribute("open"); action(); };
  const pinned = pins.includes(entry.key);
  const proposal = canDecideRow(entry);
  const movable = (isPx && detail.mayEdit) || teamPublishable(entry, pxTiers);
  const editable = isPx && entry.row.scope && !entry.row.reviewId ? collections.filter((item) => item.may_edit) : [];
  const linkColor = (key: string) => tierByKey.get(rowByKey.get(key)?.tier ?? "")?.color;
  const links = (list: PageLink[], data: `data-${string}`) => (
    <div className={cn(PROFILE_CARD_ROWS, "px-4 py-3")}><NoteLinkList links={list} data={data} onOpenLink={(key) => openKey(key)} linkColor={linkColor} /></div>
  );
  useImperativeHandle(backFromEdit, () => () => {
    if (!editing) return false;
    cancel();
    return true;
  }, [editing, cancel]);

  // Let the frame handle back unless Escape belongs to an editor field.
  const onEditorKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) event.preventDefault();
  };

  const primary = editing ? (
    <>
      <button type="button" className={cn(MEMORY_QUIET_BUTTON, "h-[34px] px-3.5 text-[14px]")} onClick={cancel} data-memory-note-cancel="">{t("common.cancel")}</button>
      <button type="button" className={PAGE_PRIMARY_BUTTON} disabled={busy} onClick={() => void save()} data-memory-note-save="">{t("common.save")}</button>
    </>
  ) : proposal ? (
    <button type="button" className={PAGE_PRIMARY_BUTTON} disabled={busy} onClick={() => void decideKeys([entry.key], "approve")} data-memory-note-approve="">
      <Check size={15} aria-hidden="true" />{t("memoryManager.reviewApprove")}
    </button>
  ) : detail.mayEdit ? (
    <button type="button" className={PAGE_PRIMARY_BUTTON} onClick={() => setEditing(true)} data-memory-note-edit="">
      <Pencil size={15} aria-hidden="true" />{t("memoryManager.edit")}
    </button>
  ) : undefined;

  return (
    <article className="flex min-w-0 flex-col" data-memory-note="" data-memory-note-key={entry.key} onKeyDown={editing ? onEditorKey : undefined}>
      <PageHeader
        name="memory-note"
        icon={FileText}
        title={detail.title}
        subtitle={<span data-memory-note-line="">{line}</span>}
        actions={primary}
        primary={<>
          <span className="flex min-w-0 flex-wrap items-center gap-1.5" data-memory-note-chips="">
            {tier && <span className="inline-flex items-center gap-1.5 rounded-full bg-raised px-2 py-px text-[11px] font-medium leading-4 text-ink"><Swatch color={tier.color} />{tier.name}</span>}
            {detail.tags.map((tag) => <TagChip key={tag}>{tag}</TagChip>)}
            {entry.row.status === "proposed" && <TagChip>{t("memoryManager.proposed")}</TagChip>}
            {pinned && <span className="inline-flex items-center gap-1 rounded-full bg-raised px-2 py-px text-[11px] leading-4 text-ink" data-memory-note-pinned=""><Pin size={11} aria-hidden="true" />{t("memoryManager.nav.pinned")}</span>}
          </span>
          {!editing && (
            <PageMenu name="memory-note" menuRef={menuRef} label={t("memoryManager.note.more")}>
              {proposal && detail.mayEdit && <PageMenuItem icon={Pencil} onClick={run(() => setEditing(true))} data-memory-note-edit="">{t("memoryManager.edit")}</PageMenuItem>}
              <PageMenuItem icon={pinned ? PinOff : Pin} onClick={run(() => togglePin(entry.key))} data-memory-note-pin="">{pinned ? t("memoryManager.unpin") : t("memoryManager.pin")}</PageMenuItem>
              {movable && <PageMenuItem icon={FolderInput} onClick={run(() => startMove([entry.key]))} data-memory-note-move="">{t("memoryManager.move")}</PageMenuItem>}
              <PageMenuItem icon={Network} onClick={run(() => { setMapFocus(entry.key); setView("map"); })} data-memory-note-neighbourhood="">{t("memoryManager.profile.neighbourhood")}</PageMenuItem>
              {editable.length > 0 && <CollectionItems collections={editable} onPick={(id) => run(() => void collect([entry.key], id))()} />}
              {proposal && (
                <>
                  <PageMenuSeparator />
                  <PageMenuItem icon={X} onClick={run(() => void decideKeys([entry.key], "deny"))} data-memory-note-deny="">{t("memoryManager.reviewDeny")}</PageMenuItem>
                </>
              )}
              {detail.mayEdit && !proposal && (
                <>
                  <PageMenuSeparator />
                  <PageMenuItem icon={Trash2} danger onClick={run(() => void deleteKeys([entry.key]))} data-memory-note-delete="">{t("memoryManager.delete")}</PageMenuItem>
                </>
              )}
            </PageMenu>
          )}
        </>}
        below={<MemoryNotices error={error} notice={notice} onDismiss={() => setNotice(null)} />}
      />
      <PageBody>
        <div className="grid min-w-0 items-start gap-3.5 @min-[700px]/profile:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]" data-memory-note-columns="">
          <div className={cn(PROFILE_CARD_ROWS, "min-w-0 px-[18px] py-4")} data-memory-note-body="">
            {editing ? (
              <div className="flex min-w-0 flex-col gap-3">
                <label className="block">
                  <span className={FIELD_LABEL}>{t("memoryManager.titleField")}</span>
                  <input value={draftTitle} onChange={(event) => setDraftTitle(event.target.value)} className={cn(FIELD, "text-[15px] font-medium")} aria-label={t("memoryManager.titleField")} autoFocus data-memory-rename="" />
                </label>
                {isPx && (
                  <label className="block">
                    <span className={FIELD_LABEL}>{t("memoryManager.tags")}</span>
                    <input value={draftTags} onChange={(event) => setDraftTags(event.target.value)} placeholder={t("memoryManager.tagsHint")} aria-label={t("memoryManager.tags")} className={FIELD} data-memory-tags="" />
                  </label>
                )}
                <MarkdownEditor value={draft} onChange={setDraft} minHeight={320} showCount={false} dataField="memory-manager-note" ariaLabel={t("memoryManager.editorLabel")} />
              </div>
            ) : detail.sealed
              ? <p className="text-[14px] leading-5 text-ink-secondary" data-memory-note-sealed="">{t("memoryManager.note.sealed")}</p>
              : <ReadBody body={detail.body} bodyKind={detail.bodyKind} />}
          </div>
          <div className="flex min-w-0 flex-col gap-3" data-memory-note-side="">
            <dl className={cn(PROFILE_CARD_ROWS, "grid grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 gap-y-1.5 px-4 py-3.5 text-[13.5px] leading-5 [&>:where(:not(:first-child))]:border-t-0")} aria-label={t("memoryManager.note.properties")} data-memory-note-props="">
              {props.map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="text-ink-secondary">{label}</dt>
                  <dd className="min-w-0 break-words text-ink">{value}</dd>
                </div>
              ))}
            </dl>
            {noteLinks.out.length > 0 && (
              <PageSection title={t("memoryManager.note.links")} count={noteLinks.out.length}>{links(noteLinks.out, "data-memory-note-links")}</PageSection>
            )}
            <PageSection title={t("memoryManager.note.backlinks")} count={noteLinks.back.length}>
              {noteLinks.back.length ? links(noteLinks.back, "data-memory-note-backlinks") : <p className="mx-1 text-[13px] leading-[18px] text-ink-secondary">{t("memoryManager.note.noBacklinks")}</p>}
            </PageSection>
          </div>
        </div>
      </PageBody>
    </article>
  );
}
