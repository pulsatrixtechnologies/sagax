// Memory's two small forms, in the list's place (moved out of MemoryManagerReading.tsx for My profile, #6183): a new
// note or a new folder (where, the folder, the title), and the move of the ticked notes to a tier and a folder.
import type { Dispatch, SetStateAction } from "react";

import { t } from "@/lib/i18n";
import type { MemoryTierRow } from "@/lib/memory-manager";
import { TEAM_KINDS } from "./memory-manager-helpers";
import { FIELD, PRIMARY_BUTTON } from "./memory-ui";
import type { Target } from "./useMemoryManagerActions";

export function MemoryCreateForm({ newFolder, targets, createTarget, createFolder, createTitle, createTargetRow, busy, setCreateTarget, setCreateFolder, setCreateTitle, onCancel, onCreate }: {
  /** A new folder: its name comes first, the note that opens it after. */
  newFolder: boolean;
  targets: Target[];
  createTarget: string;
  createFolder: string;
  createTitle: string;
  createTargetRow: Target | undefined;
  busy: boolean;
  setCreateTarget: Dispatch<SetStateAction<string>>;
  setCreateFolder: Dispatch<SetStateAction<string>>;
  setCreateTitle: Dispatch<SetStateAction<string>>;
  onCancel: () => void;
  onCreate: () => void;
}) {
  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col gap-3 rounded-xl border border-hairline/50 bg-panel p-5" data-memory-create-form="">
      <h2 className="text-[20px] font-semibold text-ink">{newFolder ? t("memoryManager.newFolder") : t("memoryManager.newNote")}</h2>
      <label className="block">
        <span className="mb-1.5 block text-[12px] font-medium text-ink-secondary">{t("memoryManager.where")}</span>
        <select value={createTarget} onChange={(event) => { const next = targets.find((entry) => entry.id === event.target.value); setCreateTarget(event.target.value); setCreateFolder(next?.source.kind === "team" ? "term" : next?.freeFolder ? "notes" : ""); }} className={FIELD} data-memory-create-where="">
          {targets.map((target) => <option key={target.id} value={target.id}>{target.label}</option>)}
        </select>
      </label>
      {createTargetRow && createTargetRow.source.kind === "team" && (
        <label className="block">
          <span className="mb-1.5 block text-[12px] font-medium text-ink-secondary">{t("memoryManager.folder")}</span>
          <select value={createFolder} onChange={(event) => setCreateFolder(event.target.value)} className={FIELD}>
            {TEAM_KINDS.map((kind) => <option key={kind} value={kind}>{kind}</option>)}
          </select>
        </label>
      )}
      {createTargetRow?.freeFolder && (
        <label className="block">
          <span className="mb-1.5 block text-[12px] font-medium text-ink-secondary">{t("memoryManager.folder")}</span>
          <input value={createFolder} onChange={(event) => setCreateFolder(event.target.value)} list="memory-create-folders" className={FIELD} data-memory-create-folder="" {...(newFolder ? { "data-initial-focus": "", autoFocus: true } : {})} />
          <datalist id="memory-create-folders">{createTargetRow.folders.map((folder) => <option key={folder} value={folder} />)}</datalist>
        </label>
      )}
      <label className="block">
        <span className="mb-1.5 block text-[12px] font-medium text-ink-secondary">{t("memoryManager.titleField")}</span>
        <input value={createTitle} onChange={(event) => setCreateTitle(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") onCreate(); }} className={FIELD} data-memory-create-title="" {...(newFolder ? {} : { "data-initial-focus": "", autoFocus: true })} />
      </label>
      <div className="flex items-center justify-end gap-2">
        <button type="button" className="inline-flex h-8 items-center rounded-full px-3 text-[12.5px] text-ink hover:bg-hover" onClick={onCancel}>{t("common.cancel")}</button>
        <button type="button" className={PRIMARY_BUTTON} disabled={busy || !createTitle.trim() || (newFolder && !createFolder.trim())} onClick={onCreate} data-memory-create-submit="">
          {t("memoryManager.create")}
        </button>
      </div>
    </div>
  );
}

export function MemoryMoveForm({ count, moveScope, moveTopic, pxTiers, busy, setMoveScope, setMoveTopic, onCancel, onMove }: {
  /** How many notes move. */
  count: number;
  moveScope: string;
  moveTopic: string;
  pxTiers: MemoryTierRow[];
  busy: boolean;
  setMoveScope: Dispatch<SetStateAction<string>>;
  setMoveTopic: Dispatch<SetStateAction<string>>;
  onCancel: () => void;
  onMove: () => void;
}) {
  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col gap-3 rounded-xl border border-hairline/50 bg-panel p-5" data-memory-move="">
      <h2 className="text-[20px] font-semibold text-ink">{t("memoryManager.moveConfirm")}</h2>
      <p className="text-[13px] text-ink-secondary">{t("memoryManager.moveHint", { count })}</p>
      <label className="block">
        <span className="mb-1.5 block text-[12px] font-medium text-ink-secondary">{t("memoryManager.tier")}</span>
        <select value={moveScope} onChange={(event) => setMoveScope(event.target.value)} className={FIELD} data-memory-move-tier="">
          {pxTiers.filter((tier) => tier.mayWrite).map((tier) => (
            <option key={tier.scope} value={tier.scope}>{tier.kind === "me" ? t("memoryManager.tierMine") : tier.kind === "org" ? t("memoryManager.tierOrg") : tier.name}</option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1.5 block text-[12px] font-medium text-ink-secondary">{t("memoryManager.folder")}</span>
        <input value={moveTopic} onChange={(event) => setMoveTopic(event.target.value)} list="memory-move-folders" className={FIELD} data-memory-move-folder="" />
        <datalist id="memory-move-folders">{(pxTiers.find((tier) => tier.scope === moveScope)?.folders ?? []).map((folder) => <option key={folder.id} value={folder.name} />)}</datalist>
      </label>
      <div className="flex items-center justify-end gap-2">
        <button type="button" className="inline-flex h-8 items-center rounded-full px-3 text-[12.5px] text-ink hover:bg-hover" onClick={onCancel}>{t("common.cancel")}</button>
        <button type="button" className={PRIMARY_BUTTON} disabled={busy || !moveTopic.trim()} onClick={onMove} data-memory-move-submit="">{t("memoryManager.moveConfirm")}</button>
      </div>
    </div>
  );
}
