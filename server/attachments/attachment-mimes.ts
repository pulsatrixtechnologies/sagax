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

/** Every archive the app types, said once, one row per file extension: the
 * type a file with that name is served and attached as (`mime`, read by
 * server/messages/message-file.ts mimeFor), the other declared types stored
 * under it (`aliases`), the extension it is stored under when not its own
 * (`stored`: a gzip upload is a tar.gz, stored as .tgz), and whether a
 * person's upload of it is unpacked for the bot (`unpacked`,
 * server/attachments/attachment-archives.ts). The others are a bot's plain
 * downloads: Sagax never lists or unpacks them. */
const ARCHIVE_TYPES: ReadonlyArray<{ extension: string; mime: string; aliases?: readonly string[]; stored?: string; unpacked: boolean }> = [
  { extension: ".zip", mime: "application/zip", aliases: ["application/x-zip-compressed"], unpacked: true },
  { extension: ".tar", mime: "application/x-tar", unpacked: true },
  { extension: ".tgz", mime: "application/x-compressed-tar", aliases: ["application/x-gtar"], unpacked: true },
  { extension: ".gz", mime: "application/gzip", aliases: ["application/x-gzip"], stored: ".tgz", unpacked: true },
  { extension: ".7z", mime: "application/x-7z-compressed", unpacked: true },
  { extension: ".rar", mime: "application/vnd.rar", aliases: ["application/x-rar-compressed"], unpacked: false },
  { extension: ".bz2", mime: "application/x-bzip2", unpacked: false },
  { extension: ".xz", mime: "application/x-xz", unpacked: false },
];

function storedArchiveMimes(unpacked: boolean): Readonly<Record<string, string>> {
  return Object.fromEntries(ARCHIVE_TYPES.filter((row) => row.unpacked === unpacked)
    .flatMap((row) => [row.mime, ...(row.aliases ?? [])].map((mime) => [mime, row.stored ?? row.extension])));
}

/** Archives a person may attach: the bot gets the archive and, unpacked
 * where it works, its contents (server/attachments/attachment-archives.ts). */
export const ARCHIVE_MIMES: Readonly<Record<string, string>> = storedArchiveMimes(true);

/** Archives a bot can attach as a download, never listed or unpacked, so they
 * stay out of ARCHIVE_MIMES on purpose. An upload of one is still the inert
 * `.bin` download it always was (storedFileType); only the bot's own copy is
 * typed by its name (server/bots/bot-attachment.ts passes this table to saveFile). */
export const BOT_ARCHIVE_DOWNLOAD_MIMES: Readonly<Record<string, string>> = storedArchiveMimes(false);

/** The type an archive file is served as, by its last extension (foo.tar.gz is a .gz). */
export const ARCHIVE_MIME_BY_EXTENSION: Readonly<Record<string, string>> = Object.fromEntries(ARCHIVE_TYPES.map((row) => [row.extension, row.mime]));

export const ARCHIVE_EXTENSIONS = new Set(Object.values(ARCHIVE_MIMES));

/** Useful document, audio and archive formats accepted by the upload
 * endpoint. Binaries, HTML and SVG stay out. Administration scripts are
 * plain text (ps1, psm1, psd1, bat, cmd, sh, py, vbs, reg, kix): a download
 * the bot can read, not an executable package. A PE or ELF payload that
 * claims one of those types is still refused by the content check.
 * Office/OpenDocument packages are documents, despite using ZIP internally.
 * A draw.io diagram is XML text kept as its own download (#7158), under its
 * own registered type; plain .xml is not on the list, so an upload that
 * declares it stays the inert download every unlisted type is.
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
  // Administration scripts are text the bot can hand over (#6638).
  "text/x-powershell": ".ps1",
  "text/x-powershell-module": ".psm1",
  "text/x-powershell-data": ".psd1",
  "text/x-bat": ".bat",
  "text/x-cmd": ".cmd",
  "text/x-shellscript": ".sh",
  "text/x-python": ".py",
  "text/x-vbs": ".vbs",
  "text/x-reg": ".reg",
  "text/x-kix": ".kix",
  "application/x-drawio": ".drawio",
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
