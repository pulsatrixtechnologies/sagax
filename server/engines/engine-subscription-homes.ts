// Which folder a person's own engine sign-in runs a turn from (#5898), moved
// out of engine-credentials.ts so that file stays under its size pin. The
// rule itself: a subscription turn runs from the person's own login
// directory, as every engine reads it (principal-engine-logins.ts); the
// drivers link that folder's sign-in themselves (Codex reads auth.json under
// CODEX_HOME, Claude reads it under CLAUDE_CONFIG_DIR).
import { engineFolderOf } from "./engine-folder.ts";

export { engineFolderOf };

export function subscriptionDriver(driver: string): driver is "claudeAgent" | "codex" | "grokAgent" | "kimiAgent" {
  return driver === "claudeAgent" || driver === "codex" || driver === "grokAgent" || driver === "kimiAgent";
}

/** The login folder a turn on this person's engine sign-in reads from, on
 * any subscription driver: the folder the engine's sign-in lives in. */
export function subscriptionTurnFolder(_driver: string, loginFolder: string): string {
  return loginFolder;
}