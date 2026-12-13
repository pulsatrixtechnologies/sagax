// M-20261210-026: a file link a bot writes may name a file on the computer it
// worked on, outside the conversation's folders (`~/Desktop/drawing.svg`).
// That computer is one person's own, so only that person opens it from there:
// - a solo server runs on the person's computer: its home folder is one more
//   root for them alone (MessageFileHome, server/messages/message-file.ts);
// - an organization server is another machine: the file is read on the
//   person's own computer through their desktop app, with the read_file that
//   attach_file uses (pullDesktopFile, server/index-leaves/personPlaces.ts),
//   for a link in a conversation that belongs to them.
// Anyone else (a channel guest, another member, a session with no person)
// gets null: the link opens only what the conversation's folders hold, and
// no one's computer is read for someone else.
import { posix, win32 } from "node:path";

import { pullDesktopFile } from "../desktop/desktop-bridge-tools.ts";
import type { DesktopBridgeOperation } from "../desktop/desktop-bridge.ts";
import { PROTECTED_PATH_REFUSAL } from "../../electron/personal-secret-paths.mjs";
import { sensitiveReadPath } from "../safety/sensitive-path.ts";
import { inSecretFolder } from "../secret-folder.ts";
import { homeRelativePath, messageFileMaxBytes, mimeFor } from "./message-file.ts";

export interface ComputerFile { name: string; mime: string; bytes: Buffer }

export type ComputerFiles =
  | { kind: "home"; home: string }
  | { kind: "desktop"; read(path: string): Promise<ComputerFile> };

export interface ComputerFilesHost {
  /** An organization server: every member's work on one machine that is no one's computer. */
  organization: boolean;
  /** This server's own home folder. */
  home(): string;
  /** The person of this server's computer (a solo server). */
  computerPerson(): string;
  /** The person a bot conversation belongs to; null for a room. */
  threadPerson(threadId: string): string | null;
  /** The person's own connected computer; null when it is offline or set to never. */
  desktop(person: string): { id: string } | null;
  /** One operation on that computer, asked by the person (no bot, no card). */
  request(person: string, operation: DesktopBridgeOperation, desktopId: string): Promise<unknown>;
}

function failure(status: number, message: string, code?: string): Error & { status: number; code?: string } {
  return Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
}

const person = (value: string | null | undefined) => value?.trim().toLowerCase() || "";
const WINDOWS_PATH = /^[a-z]:[\\/]/i;

/** The computer a reader may open a bot's file link on, beyond the
 * conversation's folders; null when there is none for this reader. */
export function computerFilesFor(host: ComputerFilesHost, readerId: string, threadId: string): ComputerFiles | null {
  const reader = person(readerId);
  if (!reader) return null;
  if (!host.organization) return reader === person(host.computerPerson()) ? { kind: "home", home: host.home() } : null;
  if (person(host.threadPerson(threadId)) !== reader) return null;
  return { kind: "desktop", read: (path) => readOnComputer(host, reader, path) };
}

/** One file of the reader's own computer. An absolute or `~/…` path only:
 * a relative name means the bot's folder and a network share is never
 * looked up. Hidden and credential files are refused, as for attach_file. */
async function readOnComputer(host: ComputerFilesHost, reader: string, path: string): Promise<ComputerFile> {
  const onComputer = homeRelativePath(path) !== null || WINDOWS_PATH.test(path) || (path.startsWith("/") && !path.startsWith("//"));
  if (!onComputer) throw failure(404, "the linked file is unavailable");
  if (inSecretFolder(path) || sensitiveReadPath(path)) {
    throw failure(403, "hidden and credential files are not opened from a chat link", "secret_file");
  }
  const desktop = host.desktop(reader);
  if (!desktop) throw failure(503, "the computer that holds this file is offline", "computer_offline");
  const name = (WINDOWS_PATH.test(path) || path.includes("\\") ? win32 : posix).basename(path);
  const mime = mimeFor(name);
  try {
    const bytes = await pullDesktopFile((operation) => host.request(reader, operation, desktop.id), path, messageFileMaxBytes(mime));
    return { name, mime, bytes };
  } catch (error) {
    const { status, code } = error as { status?: number; code?: string };
    if (code === "not_connected") throw failure(503, "the computer that holds this file is offline", "computer_offline");
    if (status === undefined && /ENOENT|no such file|not a file|cannot find/i.test((error as Error).message)) {
      throw failure(404, "the linked file is unavailable");
    }
    // The desktop refuses a protected path with this sentence and no status.
    // Leaving that error as it arrived answered 500.
    if ((error as Error).message === PROTECTED_PATH_REFUSAL) {
      throw failure(403, "hidden and credential files are not opened from a chat link", "secret_file");
    }
    throw error;
  }
}
