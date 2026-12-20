/** The registration schema of the desktop bridge: moved out of
 * desktop-bridge.ts (that pair used to import each other and madge counted
 * the cycle, #8824), and it imports NO_CONTROL and the capabilities schema
 * from desktop-bridge-operation.ts, never from desktop-bridge.ts (see
 * server/import-cycles.test.ts). No behavior change; desktop-bridge.ts
 * re-exports every name below. */
import { z } from "zod";

import { NO_CONTROL, desktopBridgeCapabilities } from "./desktop-bridge-operation.ts";

const ABSOLUTE_PATH = /^(?:\/|[a-zA-Z]:[\\/]|\\\\)/;

export const desktopBridgeRegistration = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(120).regex(NO_CONTROL),
  platform: z.enum(["darwin", "win32", "linux"]),
  /** Where this desktop keeps the files people attach (its own temp folder). */
  attachmentsDir: z.string().min(2).max(1024).regex(ABSOLUTE_PATH).regex(NO_CONTROL),
  capabilities: desktopBridgeCapabilities,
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