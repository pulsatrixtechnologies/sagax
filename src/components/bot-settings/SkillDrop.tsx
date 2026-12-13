import { Plus, Upload } from "lucide-react";
import { t } from "@/lib/i18n";
import { PRIMARY_PILL } from "../SettingsPrimitives";

// A directory reader returns batches. Keep the relative paths the folder
// picker supplies so both entries use the same checks and preview.
export async function droppedFolder(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
    Object.defineProperty(file, "webkitRelativePath", { value: entry.fullPath.slice(1) });
    return [file];
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const files: File[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return files;
    for (const child of batch) files.push(...await droppedFolder(child));
  }
}

export function SkillDrop({ onAdd, onDrop }: { onAdd: () => void; onDrop: (data: DataTransfer) => void }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-accent/50 bg-accent/5 p-6 text-center text-[14px]"
      onDragOver={event => event.preventDefault()}
      onDrop={event => { event.preventDefault(); event.stopPropagation(); onDrop(event.dataTransfer); }}>
      <Upload className="rounded-xl bg-accent/10 p-3 text-accent-text" size={44} aria-hidden />
      <strong className="font-medium">{t("botPanel.skills.empty")}</strong>
      <span className="text-ink-secondary">{t("botProfile.instructions.drop")}</span>
      <button type="button" className={PRIMARY_PILL} onClick={onAdd}><Plus size={14} aria-hidden />{t("common.add")}</button>
    </div>
  );
}
