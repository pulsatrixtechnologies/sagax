import { readdirSync } from "node:fs";
import { join } from "node:path";
import { ENGINE_SIGN_IN_NOTES } from "../../../shared/engine-sign-in-words.ts";
import { codingAgent } from "./coding-agent.ts";

function hasSession(path: string): boolean {
  try {
    return readdirSync(path, { recursive: true, withFileTypes: true }).some((entry) =>
      entry.isFile() && ["auth.json", "auth-state.json", "credentials.enc"].includes(entry.name));
  } catch { return false; }
}

export const MinimaxCodeAgentDriver = codingAgent({
  driverKind: "minimaxCodeAgent",
  displayName: "MiniMax Code",
  cli: "mcode",
  argument: "acp",
  packageName: "@minimax-ai/code",
  mode: "permissionMode",
  fullMode: "bypassPermissions",
  loginNote: ENGINE_SIGN_IN_NOTES.minimaxCode,
  isAuthenticated(env) {
    const home = env.HOME || env.USERPROFILE;
    const root = env.MINIMAX_DATA_DIR || (home && join(home, ".minimax"));
    return !!root && hasSession(join(root, "auth"));
  },
});
