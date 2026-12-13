// One bot's own desk. Shared and pool desks have no bot id.
import { createHash } from "node:crypto";
import { join } from "node:path";

import { DATA_DIR } from "../config.ts";
import type { LocalVmTarget } from "./local-vm-target.ts";

/** Derive filesystem and container identities from a digest, never from a
 * bot's display name or a caller-controlled path fragment. */
export function buildPerBotLocalVmTarget(botId: string, container: string): LocalVmTarget {
  const digest = createHash("sha256").update(botId).digest("hex");
  const short = digest.slice(0, 16);
  return {
    key: `bot:${digest}`,
    containerName: `${container}-${short}`,
    workspaceDir: join(DATA_DIR, "vm-homes", short),
    viewerPort: null,
    label: digest,
    botId,
  };
}
