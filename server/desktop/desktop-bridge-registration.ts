/** The registration schema of the desktop bridge and the small patterns it
 * shares with the operation schema: moved out of desktop-bridge.ts so
 * desktop-bridge-operation.ts can name the registration type without importing
 * from desktop-bridge.ts (that import closed a value/type loop across the two,
 * see server/import-cycles.test.ts). No behavior change; desktop-bridge.ts
 * re-exports every name below. */
import { z } from "zod";

// oxlint-disable-next-line no-control-regex
export const NO_CONTROL = /^[^\u0000-\u001f\u007f]*$/;

const ABSOLUTE_PATH = /^(?:\/|[a-zA-Z]:[\\/]|\\\\)/;

export const desktopBridgeRegistration = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(120).regex(NO_CONTROL),
  platform: z.enum(["darwin", "win32", "linux"]),
  /** Where this desktop keeps the files people attach (its own temp folder). */
  attachmentsDir: z.string().min(2).max(1024).regex(ABSOLUTE_PATH).regex(NO_CONTROL),
  capabilities: z.object({
    shell: z.boolean(), files: z.boolean(), fetch: z.boolean(), browser: z.boolean(), computer: z.boolean(), localVm: z.boolean(),
    /** Optional so a desktop that predates local models still registers. */
    localModels: z.boolean().optional(),
    /** The Apple apps of a Mac (electron/mac-apps.mjs). Optional for older desktops. */
    macApps: z.boolean().optional(),
    /** The media paths of the person's local servers (images, speech,
     * transcription, voices; D-20261129-059). A desktop without it is never
     * sent one (`request`). */
    localMedia: z.boolean().optional(),
    /** A local chat of up to 32 MiB, its answer streamed back in blocks
     * (#5922). A desktop without it takes 1 MB of chat JSON and answers in
     * one body (`request` refuses it a larger chat). */
    localChatStream: z.boolean().optional(),
    agentSessions: z.boolean().optional(),
  }).strict(),
  version: z.string().max(40).optional(),
  /** Other names this same computer registered under (2026-12-06): macOS
   * gives a computer a network name that changes with the network
   * ("name.localdomain", "name.local"), and an older app registered under
   * it. The server folds those rows into this one (`register`), so the
   * person keeps one row per computer and its access level. Optional, so an
   * older app still registers. */
  aliases: z.array(z.string().min(1).max(120).regex(NO_CONTROL)).max(4).optional(),
}).strict();
export type DesktopBridgeRegistration = z.infer<typeof desktopBridgeRegistration>;