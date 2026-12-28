// Lets a bot hand a finished file to the user as a real chat attachment.
// The source is opened with the same hardened resolver the message-file route
// uses (realpath containment, O_NOFOLLOW, size cap), then copied into the
// private attachment store, so the chat never needs to reach into a bot's
// workspace or VM home afterwards.
import { realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, posix, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BOT_ARCHIVE_DOWNLOAD_MIMES,
  extensionForFileMime,
  extensionForMime,
  imageMaxBytes,
  maxBytesForFileMime,
  saveFile,
  saveImage,
} from "../attachments/attachments.ts";
import { personalSecretRelative } from "../../electron/personal-secret-paths.mjs";
import { mimeFor, openFileSavedSince, openMessageFile, referencedPathIdentity, type OpenedMessageFile } from "../messages/message-file.ts";
import { credentialReadPath, procSecretPath } from "../safety/sensitive-path.ts";
import { inSecretFolder } from "../secret-folder.ts";
import type { Message } from "../store.ts";

export type BotAttachment = NonNullable<Message["attachments"]>[number];

export const ATTACH_SUPPORTED_TYPES =
  "images (png, jpg, gif, webp), video (mp4, webm, mov), audio (mp3, m4a, aac, wav, ogg, opus, flac), " +
  "pdf, Word/Excel/PowerPoint and OpenDocument files, csv, tsv, txt, md, json, rtf, drawio diagrams, " +
  "plain text scripts (ps1, psm1, psd1, bat, cmd, sh, py, vbs, reg, kix), " +
  "and archives (zip, rar, 7z, tar, gz, tgz, bz2, xz)";

function statusError(status: number, message: string, code?: string): Error & { status: number; code?: string } {
  return Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
}

/** Full access on a host engine may hand the person any readable file.
 * Ask, Auto, Custom and a VM turn never get this. */
export function grantsAnyReadableFile(input: { level: string; deliversSavedFiles: boolean; guest: boolean }): boolean {
  return input.level === "full" && input.deliversSavedFiles && !input.guest;
}

/** The route passes the grant only when the turn was minted with it, still
 * delivers host files, and is not a VM turn. */
export function attachAnyReadable(input: { anyReadableFiles?: boolean; deliversSavedFiles?: boolean; guest: boolean }): boolean {
  return input.anyReadableFiles === true && input.deliversSavedFiles === true && !input.guest;
}

/** Map a path inside a VM's durable workspace (for example
 * /home/cua/workspace/report.pdf, optionally as a file:// URL) onto the host
 * directory that is bind-mounted there. Anything outside the guest workspace,
 * including `..` escapes, is not a VM path and returns null. */
export function guestWorkspaceToHost(input: string, guestRoot: string, hostRoot: string): string | null {
  let value = input.trim();
  if (/^file:\/\//i.test(value)) {
    try {
      value = decodeURIComponent(new URL(value).pathname);
    } catch {
      return null;
    }
  }
  if (!value.startsWith("/")) return null;
  const normalized = posix.normalize(value);
  const relative = posix.relative(guestRoot, normalized);
  if (!relative || relative === ".." || relative.startsWith("../") || posix.isAbsolute(relative)) return null;
  return join(hostRoot, ...relative.split("/"));
}

/** A display name for the chat: the model's suggestion if it gave one, else
 * the file's own name. Directory parts are dropped, never trusted. */
function displayNameFor(requested: string | undefined, fallback: string): string {
  const cleaned = requested?.trim().replace(/\\/g, "/");
  const name = cleaned ? posix.basename(cleaned) : "";
  return name || fallback;
}

export interface SaveBotAttachmentInput {
  /** What the model passed: a host path, a path relative to a root, or a VM
   * guest path when `guest` is supplied. */
  path: string;
  name?: string;
  onBytes?: (copied: number, total: number) => void;
  onStart?: () => void;
  /** Host directories the bot may read from (its working folder, workspace). */
  roots: readonly string[];
  /** M-20261216-012: bot workspaces whose projects/ this conversation leaves
   * out (closedProjectsForThread): never attached, from the roots or from
   * the places below. */
  closedProjects?: readonly string[];
  /** The bot's mounted Local VM, if any. */
  guest?: { root: string; host: string };
  /** A host engine's turn may also deliver a file it saved this turn outside
   * the roots, at a place the person named: one copied file, never a folder
   * or a link grant (openFileSavedSince). Absent: roots only, as before. */
  savedThisTurn?: { since: number; refuse: readonly string[] };
  /** Full access on a host engine: any readable file outside hidden folders,
   * secret stores and `refuse`. Absent for Ask, Auto, Custom and a VM turn. */
  anyReadable?: { refuse: readonly string[] };
}

/** The roots first. Only their outside_workspace refusal falls through to a
 * file this turn saved elsewhere, then to any readable file when that grant
 * is set, so a missing or oversized file in the working folder still says
 * exactly that. */
async function openSource(
  path: string,
  roots: readonly string[],
  savedThisTurn: SaveBotAttachmentInput["savedThisTurn"],
  anyReadable: SaveBotAttachmentInput["anyReadable"],
  closedProjects: readonly string[],
): Promise<OpenedMessageFile> {
  try {
    return await openMessageFile(path, roots, { closedProjects });
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== "outside_workspace") throw error;
    if (savedThisTurn) {
      try {
        return await openFileSavedSince(path, { ...savedThisTurn, closedProjects });
      } catch (savedError) {
        if (!anyReadable || (savedError as { code?: unknown } | null)?.code !== "outside_workspace") throw savedError;
        return openAnyReadableFile(path, anyReadable, closedProjects);
      }
    }
    if (!anyReadable) throw error;
    return openAnyReadableFile(path, anyReadable, closedProjects);
  }
}

/** An absolute path the person named. A relative path stays in the roots. */
function absoluteRequested(input: string): string | null {
  const value = input.trim();
  if (/^file:\/\//i.test(value)) {
    try {
      return fileURLToPath(value);
    } catch {
      return null;
    }
  }
  if (!isAbsolute(value) || value.startsWith("\\\\") || value.startsWith("//")) return null;
  return value;
}

function heldBy(root: string, candidate: string): boolean {
  const suffix = relative(root, candidate);
  return suffix !== ".." && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix);
}

/** Hidden folders, secret stores and credential names. A source file whose
 * name only looks like a credential (token.ts) is not a secret. No bytes
 * are read here. */
function readableFileRefused(canonical: string): boolean {
  const parts = canonical.split(/[\\/]+/).filter(Boolean);
  if (parts.some((part) => part.startsWith("."))) return true;
  if (inSecretFolder(canonical) || credentialReadPath(canonical) || procSecretPath(canonical)) return true;
  for (let index = 0; index < parts.length; index += 1) {
    if (personalSecretRelative(parts.slice(index).join("/"))) return true;
  }
  return false;
}

/** One regular file outside the working folder, for a full-access host turn.
 * The open is openMessageFile with the file's own folder as the root, after
 * the hidden-folder and secret checks, so a refused path is never copied. */
async function openAnyReadableFile(href: string, options: { refuse: readonly string[] }, closedProjects: readonly string[]): Promise<OpenedMessageFile> {
  const requested = absoluteRequested(href);
  if (!requested) throw statusError(403, "that file is outside your working folder", "outside_workspace");
  let canonical: string;
  try {
    canonical = await realpath(requested);
  } catch {
    throw statusError(404, "the linked file is unavailable");
  }
  if (readableFileRefused(canonical)) {
    throw statusError(403, "files in hidden folders or secret stores can't be attached", "secret_file");
  }
  const refused = (await Promise.all(options.refuse.map((root) => realpath(root).catch(() => null))))
    .filter((root): root is string => Boolean(root));
  if (refused.some((root) => heldBy(root, canonical))) {
    throw statusError(403, "files in the app's own data can't be attached", "outside_workspace");
  }
  const info = await stat(canonical);
  if (!info.isFile()) throw statusError(400, "the link does not point to a file");
  return openMessageFile(canonical, [dirname(canonical)], { closedProjects });
}

/** The file outside every folder of the bot's that only Full access lets this request attach, by its real path; null when
 * it needs no such grant, or cannot be attached at all. Nothing of it is read. */
export async function fileFullAccessGives(input: SaveBotAttachmentInput): Promise<string | null> {
  const { anyReadable, guest, closedProjects = [] } = input;
  if (!anyReadable || guest) return null;
  const requested = input.path.trim();
  try {
    await (await openSource(requested, input.roots, input.savedThisTurn, undefined, closedProjects)).handle.close();
    return null;
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== "outside_workspace") return null;
  }
  try {
    await (await openAnyReadableFile(requested, anyReadable, closedProjects)).handle.close();
    return await realpath(absoluteRequested(requested)!);
  } catch {
    return null;
  }
}

export interface SavedBotAttachment {
  attachment: BotAttachment;
  bytes: number;
}

export async function saveBotAttachment(input: SaveBotAttachmentInput): Promise<SavedBotAttachment> {
  const requested = input.path.trim();
  if (!requested) throw statusError(400, "path is required");
  const guestHost = input.guest ? guestWorkspaceToHost(requested, input.guest.root, input.guest.host) : null;
  // A bot with a VM works in it: a relative path means its VM workspace first.
  const roots = input.guest ? [input.guest.host, ...input.roots] : input.roots;
  // A VM turn never reads the host outside its own folders.
  const file = await openSource(
    guestHost ?? requested,
    roots,
    input.guest ? undefined : input.savedThisTurn,
    input.guest ? undefined : input.anyReadable,
    input.closedProjects ?? [],
  );
  try {
    return await storeBotAttachment(
      { name: file.name, bytes: file.bytes, read: file.read, stream: () => file.stream({ start: 0, autoClose: false }) },
      input.name,
      requested,
      { ...input, downloadOnly: Boolean(input.anyReadable) && !input.guest },
    );
  } finally {
    await file.handle.close().catch(() => undefined);
  }
}

/** The largest file of this name attach_file takes (images and the other
 * kinds have their own ceilings, as an upload). */
export function botAttachmentMaxBytes(fileName: string): number {
  const mime = mimeFor(fileName);
  return extensionForMime(mime) ? imageMaxBytes() : maxBytesForFileMime(mime);
}

/** #5138: a file read from the person's own place (their computer or their
 * server environment), handed to the chat with the same checks. */
export async function saveBotAttachmentBytes(input: { fileName: string; bytes: Buffer; name?: string; onStart?: () => void }): Promise<SavedBotAttachment> {
  const bytes = input.bytes;
  return storeBotAttachment({ name: basename(input.fileName.replace(/\\/g, "/")), bytes: bytes.length, read: async () => bytes, stream: async function* () { yield bytes; } }, input.name, undefined, input);
}

/** Copy one source into the private attachment store, as an image or a file. */
async function storeBotAttachment(
  file: { name: string; bytes: number; read: () => Promise<Buffer>; stream: () => AsyncIterable<Uint8Array> },
  requestedName: string | undefined,
  source?: string,
  progress?: Pick<SaveBotAttachmentInput, "onStart" | "onBytes"> & { downloadOnly?: boolean },
): Promise<SavedBotAttachment> {
  const mime = mimeFor(file.name);
  const name = displayNameFor(requestedName, file.name);
  const from = source?.trim() ? { source: source.trim() } : {};
  if (extensionForMime(mime)) {
    if (file.bytes > imageMaxBytes()) throw statusError(413, `image exceeds ${imageMaxBytes()} bytes`);
    progress?.onStart?.();
    const saved = saveImage(await file.read(), mime);
    // The name lets the reply's inline picture of this file show the copy (deliveredCopy).
    return { attachment: { kind: "image", path: saved.path, mime: saved.mime, name, ...from }, bytes: saved.bytes };
  }
  // A plain-download archive (rar, bz2, xz) is a type only this path knows: it is
  // stored under its own extension, never listed or unpacked.
  const plainArchive = Boolean(BOT_ARCHIVE_DOWNLOAD_MIMES[mime]);
  // Full access already allowed this readable file. A type the chat does not
  // preview is still handed over, as a download, with the same size cap.
  if (!extensionForFileMime(mime) && !plainArchive && !progress?.downloadOnly) {
    throw statusError(415, `${file.name} is not a supported attachment type. Supported: ${ATTACH_SUPPORTED_TYPES}.`);
  }
  // Same per-kind ceilings as an upload: 1 GiB videos, 250 MiB otherwise.
  const maximum = maxBytesForFileMime(mime);
  if (file.bytes > maximum) throw statusError(413, `file exceeds ${maximum} bytes`);
  progress?.onStart?.();
  const stream = async function* () {
    let copied = 0;
    for await (const chunk of file.stream()) {
      yield chunk;
      copied += chunk.length;
      progress?.onBytes?.(copied, file.bytes);
    }
  };
  const saved = await saveFile(stream(), name || basename(file.name), mime, {
    expectedBytes: file.bytes,
    ...(plainArchive ? { extraMimes: BOT_ARCHIVE_DOWNLOAD_MIMES } : {}),
  });
  return { attachment: { kind: "file", path: saved.path, mime: saved.mime, name: saved.name, ...from }, bytes: saved.bytes };
}

/**
 * The copy a bot delivered with attach_file of a file its reply shows or
 * links: the rule a link in the chat follows
 * (src/components/AttachmentGallery.tsx replyAttachmentGroup). A link to the
 * source the bot saved resolves the delivered copy by its source path first,
 * so a renamed attachment still opens; the display name is the fallback.
 * Only the reply's author counts, and a delivery matched twice is refused.
 */
export function deliveredCopy(
  messages: readonly Message[],
  reply: Message,
  name: string,
  href?: string,
): Exclude<BotAttachment, { kind: "audio" }> | null {
  const byId = new Map(messages.map((message) => [message.id, message]));
  const author = reply.from?.botId;
  let wanted: string | undefined;
  if (href) {
    try {
      wanted = referencedPathIdentity(href);
    } catch { /* keep name fallback */ }
  }
  const inScope: Exclude<BotAttachment, { kind: "audio" }>[] = [];
  for (let message: Message | undefined = reply; message?.role === "bot"; message = message.parentId ? byId.get(message.parentId) : undefined) {
    if (message.from?.botId !== author) continue;
    for (const attachment of message.attachments ?? []) {
      if (attachment.kind === "audio") continue;
      inScope.push(attachment);
    }
  }
  if (wanted !== undefined) {
    const bySource = inScope.filter((attachment) => {
      if (!attachment.source) return false;
      try {
        return referencedPathIdentity(attachment.source) === wanted;
      } catch {
        return false;
      }
    });
    if (bySource.length > 1) return null;
    if (bySource.length === 1) return bySource[0]!;
  }
  const byName = inScope.filter((attachment) => attachment.name === name);
  return byName.length === 1 ? byName[0]! : null;
}

export type AttachForTurnOutcome<S> =
  | { status: "attached"; saved: S }
  | { status: "limit" }
  | { status: "ended" };

/**
 * Attach one file for one provider turn. Two things must hold while the copy
 * is awaited, so both are handled here rather than in the route:
 *
 * - The per-turn count is exact under parallel calls: the slot is reserved
 *   before the await, so simultaneous calls cannot all pass the same check.
 *   A call that fails or is refused gives its slot back.
 * - Nothing is published for a turn that ended (stopped, replaced, deleted, or
 *   moved) while the copy ran. `stillLive` is asked again after the await,
 *   just before `publish`, and the copy is discarded when it says no.
 */
export async function attachForTurn<S>(
  turn: { attachedFiles?: number },
  max: number,
  hooks: {
    save: () => Promise<S>;
    stillLive: () => boolean;
    publish: (saved: S) => void;
    discard: (saved: S) => void;
  },
): Promise<AttachForTurnOutcome<S>> {
  const used = turn.attachedFiles ?? 0;
  if (used >= max) return { status: "limit" };
  turn.attachedFiles = used + 1;
  let saved: S | undefined;
  let published = false;
  try {
    saved = await hooks.save();
    if (!hooks.stillLive()) return { status: "ended" };
    hooks.publish(saved);
    published = true;
    return { status: "attached", saved };
  } finally {
    if (!published) {
      turn.attachedFiles = Math.max(0, (turn.attachedFiles ?? 1) - 1);
      if (saved !== undefined) hooks.discard(saved);
    }
  }
}
