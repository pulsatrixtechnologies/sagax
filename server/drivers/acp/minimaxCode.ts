import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ENGINE_SIGN_IN_NOTES } from "../../../shared/engine-sign-in-words.ts";
import { DeviceAuthController, type DeviceAuthOptions, type DeviceSignIn } from "../device-auth.ts";
import { codingAgent } from "./coding-agent.ts";

// mcode writes non-secret state even while waiting for approval. Never
// count that file's presence, or an unrelated profile, as confirmation.
function authenticated(path: string): boolean {
  try { return JSON.parse(readFileSync(path, "utf8")).status === "authenticated"; }
  catch { return false; }
}

function authDirectory(env: Record<string, string | undefined>): string | undefined {
  const home = env.HOME || env.USERPROFILE;
  const root = env.MINIMAX_DATA_DIR || (home && join(home, ".minimax"));
  return root && join(root, "auth");
}

const MINIMAX_DEVICE_SIGN_IN: DeviceSignIn = {
  provider: "minimax",
  product: "MiniMax Code",
  account: "MiniMax",
  homeEnv: "MINIMAX_DATA_DIR",
  homeDir: ".minimax",
  loginArgs: ["login", "--region", "global", "--no-browser"],
  install: "Install @minimax-ai/code and try again.",
  failure: () => "MiniMax Code sign-in did not finish. Start sign-in again for a new code.",
  signedIn(env) {
    const root = authDirectory(env);
    return !!root && authenticated(join(root, "prod", "en", "mcode-public", "auth-state.json"));
  },
};

export class MinimaxDeviceAuthController extends DeviceAuthController {
  constructor(options: DeviceAuthOptions) { super(MINIMAX_DEVICE_SIGN_IN, options); }
}

function hasSession(path: string): boolean {
  try {
    const files = readdirSync(path, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    const states = files.filter((entry) => entry.name === "auth-state.json");
    if (states.length) return states.some((entry) => authenticated(join(entry.parentPath, entry.name)));
    return files.some((entry) => entry.name === "auth.json" || entry.name === "credentials.enc");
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
    const root = authDirectory(env);
    return !!root && hasSession(root);
  },
});
