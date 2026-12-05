// What a note's page says and edits, whichever page draws it (moved out of MemoryNoteView.tsx for My profile,
// #6183): the line under its title (where it is, when and by whom it changed), its Properties, its draft while it
// is edited, and the list of the notes it links to or is linked from.
import { useEffect, useState, type ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";

import { t } from "@/lib/i18n";
import type { MemoryNoteDetail } from "@/lib/memory-manager";
import type { JournalFacts, PageLink, PageRow, PageTier } from "@/lib/memory-page";
import { AuthorBadge, fullDate, relLabel, Swatch } from "./memory-ui";

export interface NoteSave {
  title: string;
  body: string;
  tags: string[];
}

/** The note's draft: the title, the tags and the text while Edit is on; Save keeps the page, Cancel puts them back. */
export function useNoteDraft(detail: MemoryNoteDetail, onSave: (next: NoteSave) => Promise<boolean>, startEditing?: boolean) {
  const [editing, setEditing] = useState(Boolean(startEditing && detail.mayEdit));
  const [draft, setDraft] = useState(detail.body);
  const [draftTitle, setDraftTitle] = useState(detail.title);
  const [draftTags, setDraftTags] = useState(detail.tags.join(", "));

  useEffect(() => {
    setDraft(detail.body);
    setDraftTitle(detail.title);
    setDraftTags(detail.tags.join(", "));
  }, [detail]);

  const save = async () => {
    const ok = await onSave({ title: draftTitle.trim() || detail.title, body: draft, tags: draftTags.split(",").map((tag) => tag.trim()).filter(Boolean) });
    if (ok) setEditing(false);
  };
  const cancel = () => { setEditing(false); setDraft(detail.body); setDraftTitle(detail.title); setDraftTags(detail.tags.join(", ")); };
  return { editing, setEditing, draft, setDraft, draftTitle, setDraftTitle, draftTags, setDraftTags, save, cancel };
}

export function noteLocation(tierName: string | undefined, folderPath: PageRow["folderPath"]): string {
  return [tierName, folderPath].filter(Boolean).join(" / ");
}

/** The line under the title and the Properties rows. `modeInLine` (My profile): how an edit is kept ("an edit is
 * saved at once") ends the line; otherwise it follows the tier's name in Properties. */
export function noteFacts({ entry, detail, tier, facts, modeInLine = false }: {
  entry: PageRow;
  detail: MemoryNoteDetail;
  tier: PageTier | undefined;
  /** A bot note's journal: created, last writer, versions. */
  facts?: JournalFacts;
  modeInLine?: boolean;
}): { isPx: boolean; line: string; props: Array<[string, ReactNode]> } {
  const isPx = entry.source.kind === "perspicax";
  const author = detail.author ?? entry.row.author;
  const updatedAt = detail.updatedAt ?? entry.row.updatedAt;
  const createdAt = detail.createdAt ?? entry.row.createdAt ?? facts?.createdAt;
  const changed = relLabel(updatedAt);
  const where = noteLocation(tier?.name, entry.folderPath);
  const versions = detail.versions ?? (facts ? facts.versions : null);
  const mode = !detail.mayEdit
    ? t("memoryManager.note.modeRead")
    : detail.editMode === "review" ? t("memoryManager.note.modeReview") : t("memoryManager.note.modeDirect");
  const line = [
    where,
    changed ? (author ? t("memoryManager.note.changedBy", { when: changed, who: author }) : t("memoryManager.note.changed", { when: changed })) : "",
    modeInLine ? mode : "",
  ].filter(Boolean).join(" · ");
  const provenance = detail.provenance?.length
    ? detail.provenance.map((item) => (item.kind === "console" ? t("memoryManager.note.provConsole") : item.kind === "ticket" ? t("memoryManager.note.provTicket", { ref: item.reference }) : `${item.kind} : ${item.reference}`)).join(" · ")
    : undefined;
  // #4460: an entry moved out of a former shared memory says which one
  const origin = detail.origin ?? (entry.source.kind === "bot"
    ? t("memoryManager.note.originBot", { bot: entry.source.name })
    : entry.source.kind === "team"
      ? detail.movedFrom ? t("memoryManager.note.originMoved", { from: detail.movedFrom }) : t("memoryManager.note.originTeam")
      : undefined);
  const lastVia = facts?.rows.at(-1)?.threadTitle;

  const props: Array<[string, ReactNode]> = [
    [t("memoryManager.note.propTier"), <span className="inline-flex items-center gap-1.5">{tier && <Swatch color={tier.color} />}{tier?.name}{modeInLine ? "" : ` · ${mode}`}</span>],
    [t("memoryManager.note.propAuthor"), author ? <AuthorBadge name={author} /> : t("memoryManager.note.unknown")],
  ];
  if (createdAt) props.push([t("memoryManager.note.propCreated"), fullDate(createdAt)]);
  if (updatedAt) props.push([t("memoryManager.note.propChanged"), <span title={fullDate(updatedAt)}>{changed}</span>]);
  if (provenance || lastVia) props.push([t("memoryManager.note.propProvenance"), provenance ?? lastVia]);
  if (origin) props.push([t("memoryManager.note.propSource"), origin]);
  if (versions != null) props.push([t("memoryManager.note.propVersions"), t("memoryManager.note.versions", { n: versions })]);
  if (entry.row.path) props.push([t("memoryManager.note.propFile"), <code className="text-[12px]">{entry.row.path}</code>]);
  return { isPx, line, props };
}

/** LINKS or BACKLINKS: each note with its tier's swatch, and the sentence it is linked from. */
export function NoteLinkList({ links, data, onOpenLink, linkColor }: {
  links: PageLink[];
  /** The data attribute the page's tests find the list by. */
  data: `data-${string}`;
  onOpenLink: (key: string) => void;
  /** The swatch of the tier a linked note lives in. */
  linkColor: (key: string) => string | undefined;
}) {
  return (
    <ul className="flex flex-col gap-1" {...{ [data]: "" }}>
      {links.map((link) => (
        <li key={link.key}>
          <button type="button" className="inline-flex max-w-full items-center gap-1.5 rounded-md text-left text-[13px] text-ink hover:underline" onClick={() => onOpenLink(link.key)}>
            <Swatch color={linkColor(link.key) ?? "var(--color-ink-tertiary)"} />
            <span className="truncate font-medium">{link.title}</span>
            <ArrowUpRight size={12} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
          </button>
          {link.context && <p className="ml-3.5 mt-0.5 truncate text-[12px] text-ink-secondary">{link.context}</p>}
        </li>
      ))}
    </ul>
  );
}
