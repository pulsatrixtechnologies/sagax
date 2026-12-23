// The sentences a refused or failed attachment shows, in the person's
// language. Apart from composer-attachments.ts, which the server loads too.
import { t } from "@/lib/i18n";
import type { IntakeWords } from "./composer-attachments";

export function intakeWords(): IntakeWords {
  return {
    uploadFailed: t("composer.upload.failed"),
    unsupported: (names) => t("composer.attach.unsupported", { names }),
  };
}

/** "3 lines, 1.2 KB" under a pasted text. */
export function pasteWords(lines: number, size: string): string {
  return lines === 1 ? t("composer.paste.lineOne", { size }) : t("composer.paste.lines", { lines, size });
}
