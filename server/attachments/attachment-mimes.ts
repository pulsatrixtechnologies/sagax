/** The mime tables behind the upload endpoint: what it accepts, and the
 * extension stored on disk for each accepted type. Kept out of
 * attachments.ts, which reads them from here. */

/** Mimes the endpoint accepts, mapped to the extension stored on disk.
 * The real bytes are checked against the claimed mime (upload-content-check.ts). */
export const IMAGE_MIMES: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
};

/** Archives a person may attach: the bot gets the archive and, unpacked
 * where it works, its contents (server/attachments/attachment-archives.ts). A gzip
 * upload is a tar.gz: it is stored as .tgz. */
export const ARCHIVE_MIMES: Readonly<Record<string, string>> = {
  "application/zip": ".zip",
  "application/x-zip-compressed": ".zip",
  "application/x-tar": ".tar",
  "application/gzip": ".tgz",
  "application/x-gzip": ".tgz",
  "application/x-gtar": ".tgz",
  "application/x-compressed-tar": ".tgz",
  "application/x-7z-compressed": ".7z",
};

/** Archives a bot can attach as a download. Sagax never lists or unpacks
 * their contents, so they stay out of
 * ARCHIVE_MIMES on purpose. An upload of one is still the inert `.bin`
 * download it always was (storedFileType), which no decision asked to
 * change; only the bot's own copy is typed by its name.
 * (server/bots/bot-attachment.ts passes this table to saveFile.) */
export const BOT_ARCHIVE_DOWNLOAD_MIMES: Readonly<Record<string, string>> = {
  "application/vnd.rar": ".rar",
  "application/x-rar-compressed": ".rar",
  "application/x-bzip2": ".bz2",
  "application/x-xz": ".xz",
};

export const ARCHIVE_EXTENSIONS = new Set(Object.values(ARCHIVE_MIMES));

/** Useful document, audio and archive formats accepted by the upload
 * endpoint. Binaries, HTML, SVG, and executable/script mimes stay out.
 * Office/OpenDocument packages are documents, despite using ZIP internally.
 * The claimed mime determines the extension; an attacker-controlled filename
 * never does. */
export const FILE_MIMES: Readonly<Record<string, string>> = {
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
  "audio/opus": ".opus",
  "audio/ogg": ".ogg",
  "audio/mpeg": ".mp3",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/aac": ".aac",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/wave": ".wav",
  "audio/flac": ".flac",
  "audio/x-flac": ".flac",
  "audio/webm": ".webm",
  "text/plain": ".txt",
  "text/markdown": ".md",
  "text/csv": ".csv",
  "text/tab-separated-values": ".tsv",
  "application/json": ".json",
  "application/pdf": ".pdf",
  "application/x-ms-evtx": ".evtx",
  // Plain-text config (#5005). The stored name keeps the extension, so a
  // bot reads nginx.conf as text rather than an inert download.
  "text/x-conf": ".conf",
  "text/x-cfg": ".cfg",
  "text/x-ini": ".ini",
  "text/x-cnf": ".cnf",
  "text/x-env": ".env",
  "text/x-toml": ".toml",
  "text/x-yaml": ".yaml",
  "text/x-yml": ".yml",
  "application/rtf": ".rtf",
  "text/rtf": ".rtf",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.ms-excel": ".xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.ms-powerpoint": ".ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "application/vnd.oasis.opendocument.text": ".odt",
  "application/vnd.oasis.opendocument.spreadsheet": ".ods",
  "application/vnd.oasis.opendocument.presentation": ".odp",
  ...ARCHIVE_MIMES,
};

export function extensionForMime(mime: string | undefined): string | null {
  if (!mime) return null;
  return IMAGE_MIMES[mime.split(";")[0]!.trim().toLowerCase()] ?? null;
}

export function normalizedMime(mime: string | undefined): string | null {
  const value = mime?.split(";")[0]?.trim().toLowerCase();
  return value || null;
}

export function extensionForFileMime(mime: string | undefined): string | null {
  const value = normalizedMime(mime);
  return value ? FILE_MIMES[value] ?? null : null;
}
