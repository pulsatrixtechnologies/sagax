import { Maximize2, Pencil } from "lucide-react";
import { useState } from "react";
import { changedLines } from "./changed-lines";
import { t } from "@/lib/i18n";
import { utf8Bytes } from "@/lib/soul";
import { MarkdownEditor } from "../markdown/MarkdownEditor";
import { PILL, PRIMARY_PILL } from "../SettingsPrimitives";
import { BotPageModal } from "./BotPageModal";

export function ExpandInstructions({ name, text, limit, disabled, onSave }: {
  name: string;
  text: string;
  limit: number;
  disabled: boolean;
  onSave: (text: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const close = () => setDraft(null);
  const dismiss = () => { if (draft === text) close(); };
  const count = draft === null ? 0 : changedLines(text, draft);
  const bytes = utf8Bytes(draft ?? "");
  const over = bytes > limit;
  const title = t("botProfile.instructions.title", { name });
  const height = "max(120px, min(458px, calc(100dvh - 338px)))";

  return (
    <>
      <button type="button" data-expand-soul="" className={PILL} disabled={disabled} onClick={() => setDraft(text)}>
        <Maximize2 size={13} aria-hidden />{t("screenPanel.expand")}
      </button>
      {draft !== null && (
        <BotPageModal id="instructions" title={title} size="large" onClose={dismiss} footer={
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <span role="status" className="mr-auto inline-flex items-center gap-1 rounded-full bg-warning/10 px-2 py-1 text-[12px] text-warning">
              <Pencil size={12} aria-hidden />
              {count === 1 ? t("botProfile.instructions.changedOne") : t("botProfile.instructions.changedMany", { count })}
            </span>
            <button type="button" className={PILL} onClick={close}>{t("botProfile.instructions.discard")}</button>
            <button type="button" className={PRIMARY_PILL} disabled={over || disabled || draft === text}
              onClick={() => { onSave(draft); close(); }}>{t("common.save")}</button>
          </div>
        }>
          <MarkdownEditor ariaLabel={title} dataField="expanded-soul" value={draft} onChange={setDraft} onEscape={dismiss}
            minHeight={height} maxHeight={height} invalid={over}
            className="[&_.cm-editor]:[--md-font-size:16px] [&_.markdown-editor-fallback]:text-[16px] [&_.markdown-editor-preview]:text-[16px]"
            footer={<span className={over ? "text-danger" : undefined}>
              {t("botPanel.prompt.bytes", { count: `${bytes} / ${limit}` })}{over && t("botPanel.soul.notSaved")}
            </span>} />
        </BotPageModal>
      )}
    </>
  );
}
