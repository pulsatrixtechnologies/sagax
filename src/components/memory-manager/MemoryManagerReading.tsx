// Reading, create, move, import and preview panes for Tools > Memory.
import type { Dispatch, SetStateAction } from "react";
import { Loader2 } from "lucide-react";
import { t } from "@/lib/i18n";
import type { ImportWriters } from "@/lib/memory-import";
import type { MemoryNoteDetail, MemoryTierRow } from "@/lib/memory-manager";
import { canDecideRow, type JournalFacts, type PageLink, type PageRow, type PageTier } from "@/lib/memory-page";
import { MemoryImportDialog, type ImportDestination } from "./MemoryImportDialog";
import { MemoryNoteView, type NoteSave } from "./MemoryNoteView";
import { MemoryCreateForm, MemoryMoveForm } from "./MemoryForms";
import { teamPublishable } from "./memory-manager-helpers";
import type { Target } from "./useMemoryManagerActions";

type Screen =
  | { kind: "list" }
  | { kind: "note"; key: string; edit?: boolean }
  | { kind: "create" }
  | { kind: "move"; keys: string[] };

type View = "notes" | "map" | "tags" | "quality";

export interface MemoryManagerReadingProps {
  view: View;
  screen: Screen;
  preview: { entry: PageRow; detail: MemoryNoteDetail | null } | null;
  note: MemoryNoteDetail | null;
  noteEntry: PageRow | null;
  busy: boolean;
  pins: string[];
  targets: Target[];
  createTarget: string;
  createFolder: string;
  createTitle: string;
  newFolder: boolean;
  createTargetRow: Target | undefined;
  moveScope: string;
  moveTopic: string;
  pxTiers: MemoryTierRow[];
  meTier: MemoryTierRow | undefined;
  importOpen: boolean;
  importDestinations: ImportDestination[];
  importWriters: ImportWriters;
  noteTier: PageTier | undefined;
  noteLinks: { out: PageLink[]; back: PageLink[] };
  previewLinks: { out: PageLink[]; back: PageLink[] };
  factsByBot: Record<string, Map<string, JournalFacts> | undefined>;
  tierByKey: Map<string, PageTier>;
  rowByKey: Map<string, PageRow>;
  setScreen: Dispatch<SetStateAction<Screen>>;
  setNote: Dispatch<SetStateAction<MemoryNoteDetail | null>>;
  setPreview: Dispatch<SetStateAction<{ entry: PageRow; detail: MemoryNoteDetail | null } | null>>;
  setCreateTarget: Dispatch<SetStateAction<string>>;
  setCreateFolder: Dispatch<SetStateAction<string>>;
  setCreateTitle: Dispatch<SetStateAction<string>>;
  setMoveScope: Dispatch<SetStateAction<string>>;
  setMoveTopic: Dispatch<SetStateAction<string>>;
  setImportOpen: Dispatch<SetStateAction<boolean>>;
  setMapFocus: Dispatch<SetStateAction<string | null>>;
  setView: Dispatch<SetStateAction<View>>;
  setNotice: Dispatch<SetStateAction<{ text: string; undo?: () => Promise<void> } | null>>;
  togglePin: (key: string) => void;
  saveNote: (next: NoteSave) => Promise<boolean>;
  deleteKeys: (keys: string[]) => Promise<void>;
  /** Review (#3106): approve or deny proposals the viewer may decide. */
  decideKeys: (keys: string[], decision: "approve" | "deny") => Promise<void>;
  startMove: (keys: string[]) => void;
  createNote: () => Promise<void>;
  runMove: () => Promise<void>;
  openNote: (entry: PageRow, edit?: boolean) => Promise<void>;
  openKey: (key: string, edit?: boolean) => void;
  previewKey: (key: string) => void;
  refresh: () => void;
}

export function MemoryManagerReading(props: MemoryManagerReadingProps) {
  const {
    view, screen, preview, note, noteEntry, busy, pins, targets,
    createTarget, createFolder, createTitle, newFolder, createTargetRow,
    moveScope, moveTopic, pxTiers, meTier, importOpen, importDestinations, importWriters,
    noteTier, noteLinks, previewLinks, factsByBot, tierByKey, rowByKey,
    setScreen, setNote, setPreview, setCreateTarget, setCreateFolder, setCreateTitle,
    setMoveScope, setMoveTopic, setImportOpen, setMapFocus, setView, setNotice,
    togglePin, saveNote, deleteKeys, decideKeys, startMove, createNote, runMove, openNote, openKey, previewKey, refresh,
  } = props;

  return (
    <>
        {view === "notes" && screen.kind !== "list" && !preview && (
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5" data-memory-reading="">

            {screen.kind === "note" && !note && busy && (
              <div className="flex min-h-[160px] items-center justify-center text-ink-secondary"><Loader2 size={18} className="animate-spin" aria-label={t("memoryManager.loading")} /></div>
            )}
            {screen.kind === "note" && note && noteEntry && (
              <MemoryNoteView
                key={`${noteEntry.key}:${screen.edit ? "edit" : "read"}`}
                entry={noteEntry}
                detail={note}
                tier={noteTier}
                facts={noteEntry.source.kind === "bot" && noteEntry.row.path ? factsByBot[noteEntry.source.botId ?? ""]?.get(noteEntry.row.path) : undefined}
                linksOut={noteLinks.out}
                backlinks={noteLinks.back}
                pinned={pins.includes(noteEntry.key)}
                startEditing={screen.edit}
                busy={busy}
                onBack={() => { setScreen({ kind: "list" }); setNote(null); }}
                onPin={() => togglePin(noteEntry.key)}
                onSave={saveNote}
                onDelete={note.mayEdit ? () => void deleteKeys([noteEntry.key]) : undefined}
                onMove={(noteEntry.source.kind === "perspicax" && note.mayEdit) || teamPublishable(noteEntry, pxTiers) ? () => startMove([noteEntry.key]) : undefined}
                onApprove={canDecideRow(noteEntry) ? () => void decideKeys([noteEntry.key], "approve") : undefined}
                onDeny={canDecideRow(noteEntry) ? () => void decideKeys([noteEntry.key], "deny") : undefined}
                onNeighbourhood={() => { setMapFocus(noteEntry.key); setView("map"); }}
                onOpenLink={(key) => openKey(key)}
                linkColor={(key) => tierByKey.get(rowByKey.get(key)?.tier ?? "")?.color}
              />
            )}

            {screen.kind === "create" && (
              <MemoryCreateForm newFolder={newFolder} targets={targets} createTarget={createTarget} createFolder={createFolder} createTitle={createTitle} createTargetRow={createTargetRow} busy={busy}
                setCreateTarget={setCreateTarget} setCreateFolder={setCreateFolder} setCreateTitle={setCreateTitle} onCancel={() => setScreen({ kind: "list" })} onCreate={() => void createNote()} />
            )}

            {screen.kind === "move" && (
              <MemoryMoveForm count={screen.keys.length} moveScope={moveScope} moveTopic={moveTopic} pxTiers={pxTiers} busy={busy}
                setMoveScope={setMoveScope} setMoveTopic={setMoveTopic} onCancel={() => setScreen({ kind: "list" })} onMove={() => void runMove()} />
            )}
          </div>
        )}
        {importOpen && importDestinations.length > 0 && (
          <MemoryImportDialog
            destinations={importDestinations}
            defaultId={importDestinations.find((entry) => entry.target.kind === "perspicax" && entry.target.scope === meTier?.scope)?.id ?? importDestinations[0]!.id}
            writers={importWriters}
            onClose={() => setImportOpen(false)}
            onImported={(count) => { setNotice({ text: t("memoryManager.importedNotice", { count }) }); refresh(); }}
          />
        )}
        {/* A click on a row: the note in the content, in the list's place, left of the rail. */}
        {preview && (view === "notes" || view === "map") && (
          <div role="region" aria-label={preview.entry.row.title} className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5" data-memory-preview-panel="">
            {preview.detail ? (
              <MemoryNoteView
                key={`preview:${preview.entry.key}`}
                variant="panel"
                entry={preview.entry}
                detail={preview.detail}
                tier={tierByKey.get(preview.entry.tier)}
                facts={preview.entry.source.kind === "bot" && preview.entry.row.path ? factsByBot[preview.entry.source.botId ?? ""]?.get(preview.entry.row.path) : undefined}
                linksOut={previewLinks.out}
                backlinks={previewLinks.back}
                pinned={pins.includes(preview.entry.key)}
                busy={busy}
                onBack={() => setPreview(null)}
                onPin={() => togglePin(preview.entry.key)}
                onSave={async () => false}
                onEditPage={() => void openNote(preview.entry, true)}
                onDelete={preview.detail.mayEdit ? () => { const key = preview.entry.key; setPreview(null); void deleteKeys([key]); } : undefined}
                onMove={(preview.entry.source.kind === "perspicax" && preview.detail.mayEdit) || teamPublishable(preview.entry, pxTiers) ? () => { const key = preview.entry.key; setPreview(null); startMove([key]); } : undefined}
                onApprove={canDecideRow(preview.entry) ? () => void decideKeys([preview.entry.key], "approve") : undefined}
                onDeny={canDecideRow(preview.entry) ? () => void decideKeys([preview.entry.key], "deny") : undefined}
                onNeighbourhood={() => { setMapFocus(preview.entry.key); setPreview(null); setView("map"); }}
                onOpenLink={previewKey}
                linkColor={(key) => tierByKey.get(rowByKey.get(key)?.tier ?? "")?.color}
              />
            ) : (
              <div className="flex min-h-[160px] items-center justify-center text-ink-secondary"><Loader2 size={18} className="animate-spin" aria-label={t("memoryManager.loading")} /></div>
            )}
          </div>
        )}
    </>
  );
}
