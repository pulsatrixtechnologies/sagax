// What composer-attachments.ts says on its own, in English. A screen passes the
// person's language instead (lib/intake-words.ts). No catalog here: the server
// loads these files too.
import { formatFileBytes } from "../../shared/format-bytes.ts";

/** What intakeFiles says when a file did not make it. */
export interface IntakeWords {
  uploadFailed: string;
  unsupported: (names: string) => string;
}

export const ENGLISH_INTAKE_WORDS: IntakeWords = {
  uploadFailed: "upload failed",
  unsupported: (names) => `Unable to attach ${names}. Choose a supported image, document, audio file, or archive (zip, tar, tar.gz, 7z).`,
};

/** "12 lines, 3.4 KB": what the chip says under the preview. */
export function pasteSummary(
  a: { lines: number; size: number },
  words: (lines: number, size: string) => string = (lines, size) => `${lines} lines, ${size}`,
): string {
  return words(a.lines, formatFileBytes(a.size));
}
