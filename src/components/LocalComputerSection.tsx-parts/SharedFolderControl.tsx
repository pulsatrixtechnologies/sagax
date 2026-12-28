import { useState } from "react";
import { FolderOpen, Loader2 } from "lucide-react";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { DescribedRow, PILL, PLAIN_FIELD } from "../SettingsPrimitives";

/** Choose, change or stop sharing the one folder of this computer a private
 * desktop reads: the system's folder picker in the desktop app, its full path
 * in a browser. */
export function SharedFolderControl({ folder, busy, disabled, desktop, onSave }: {
  folder: string | null;
  busy: boolean;
  disabled: boolean;
  /** The bot whose desktop this is, when each bot has its own. */
  desktop?: string;
  onSave: (folder: string | null) => void;
}) {
  const [draft, setDraft] = useState("");
  const label = desktop ? t("vm.sharedFolder.ofBot", { name: desktop }) : t("vm.sharedFolder.title");
  const picker = typeof window === "undefined" ? undefined : window.ogb?.pickFolder;
  const pick = async () => {
    const chosen = await picker?.(folder ?? undefined);
    if (chosen && chosen !== folder) onSave(chosen);
  };
  return (
    <div role="group" aria-label={label} aria-busy={busy || undefined} data-shared-folder="" className="flex min-w-0 flex-wrap items-center gap-2">
      {picker ? (
        <button type="button" onClick={() => void pick()} disabled={disabled} className={cn(PILL, "shrink-0 gap-1.5")}>
          {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <FolderOpen size={13} aria-hidden="true" />}
          {t("vm.sharedFolder.choose")}
        </button>
      ) : !folder && (
        <form
          className="flex min-w-0 flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.trim()) onSave(draft.trim());
          }}
        >
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            disabled={disabled}
            aria-label={label}
            placeholder={t("vm.sharedFolder.placeholder")}
            className={cn(PLAIN_FIELD, "w-40 max-w-full md:w-52")}
          />
          <button type="submit" disabled={disabled || !draft.trim()} className={cn(PILL, "shrink-0 gap-1.5")}>
            {busy && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
            {t("vm.sharedFolder.share")}
          </button>
        </form>
      )}
      {folder && (
        <button type="button" onClick={() => onSave(null)} disabled={disabled} className={cn(PILL, "shrink-0")}>
          {t("vm.sharedFolder.stop")}
        </button>
      )}
    </div>
  );
}

/** What the desktop may read now, in words. */
export function SharedFolderText({ folder, guestPath, editable }: { folder: string | null; guestPath: string; editable?: boolean }) {
  if (!folder) return <>{t("vm.sharedFolder.none")}</>;
  return (
    <>
      <span className="block break-all font-mono text-ink" data-shared-folder-path="">{folder}</span>
      <span className="block">{t(editable ? "desktopFolders.writable" : "vm.sharedFolder.on", { path: guestPath })}</span>
    </>
  );
}

export function SharedFolderRow({ editable, guestPath, ...control }: Parameters<typeof SharedFolderControl>[0] & { guestPath: string; editable?: boolean }) {
  return (
    <DescribedRow
      label={t("vm.sharedFolder.title")}
      rowId="localVmSharedFolder"
      description={<SharedFolderText editable={editable} folder={control.folder} guestPath={guestPath} />}
    >
      <SharedFolderControl {...control} />
    </DescribedRow>
  );
}
