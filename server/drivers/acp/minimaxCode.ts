import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ENGINE_SIGN_IN_NOTES, MINIMAX_UPDATE_REQUIRED } from "../../../shared/engine-sign-in-words.ts";
import { DeviceAuthController, type DeviceAuthOptions, type DeviceSignIn } from "../device-auth.ts";
import { codingAgent } from "./coding-agent.ts";

// mcode writes non-secret state even while waiting for approval. Never
// count that file's presence, or an unrelated profile, as confirmation.
function loginStatus(path: string): unknown {
  try { return JSON.parse(readFileSync(path, "utf8")).status; }
  catch { return undefined; }
}

function authDirectory(env: Record<string, string | undefined>): string | undefined {
  const home = env.HOME || env.USERPROFILE;
  const root = env.MINIMAX_DATA_DIR || (home && join(home, ".minimax"));
  return root && join(root, "auth");
}

function regionStatus(env: Record<string, string | undefined>, region: "en" | "cn"): unknown {
  const root = authDirectory(env);
  return root && loginStatus(join(root, "prod", region, "mcode-public", "auth-state.json"));
}

const MINIMAX_DEVICE_SIGN_IN: DeviceSignIn = {
  provider: "minimax",
  product: "MiniMax Code",
  account: "MiniMax",
  homeEnv: "MINIMAX_DATA_DIR",
  homeDir: ".minimax",
  loginArgs: ["login", "--region", "global", "--no-browser"],
  install: "Install @minimax-ai/code and try again.",
  canRenewWithoutCode: true,
  failure: (output) => /(?:unknown|unrecognized|unsupported) (?:option|argument).*--region/i.test(output)
    ? MINIMAX_UPDATE_REQUIRED
    : "MiniMax Code sign-in did not finish. Start sign-in again for a new code.",
  signedIn: (env) => regionStatus(env, "en") === "authenticated",
  // OAuth failures share the error state. A refused stored token instead
  // writes expired, which says nothing about the current device challenge.
  expired: (env, output) => regionStatus(env, "en") === "error"
    && /\bexpired_token\b|device (?:authorization|code) (?:has )?expired/i.test(output),
  signInState: (env) => {
    const root = authDirectory(env);
    return root ? sessionState(root) : "unknown";
  },
  logoutArgs: (env) => {
    const commands = [];
    if (regionStatus(env, "en") === "authenticated") commands.push(["logout", "--region", "global"]);
    if (regionStatus(env, "cn") === "authenticated") commands.push(["logout", "--region", "cn"]);
    return commands.length ? commands : [["logout"]]; // legacy unscoped login
  },
};

export class MinimaxDeviceAuthController extends DeviceAuthController {
  constructor(options: DeviceAuthOptions) { super(MINIMAX_DEVICE_SIGN_IN, options); }
}

function sessionState(path: string): "signed-in" | "signed-out" | "unknown" {
  try {
    const files = readdirSync(path, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    const states = files.filter((entry) => entry.name === "auth-state.json");
    if (states.length) {
      const statuses = states.map((entry) => loginStatus(join(entry.parentPath, entry.name)));
      if (statuses.includes("authenticated")) return "signed-in";
      return statuses.includes(undefined) ? "unknown" : "signed-out";
    }
    return files.some((entry) => entry.name === "auth.json" || entry.name === "credentials.enc") ? "signed-in" : "signed-out";
  } catch (error) { return (error as NodeJS.ErrnoException).code === "ENOENT" ? "signed-out" : "unknown"; }
}

export const MinimaxCodeAgentDriver = codingAgent({
  driverKind: "minimaxCodeAgent",
  displayName: "MiniMax Code",
  cli: "mcode",
  argument: "acp",
  packageName: "@minimax-ai/code",
  mode: "permissionMode",
  fullMode: "bypassPermissions",
  deviceSignIn: MINIMAX_DEVICE_SIGN_IN,
  loginNote: ENGINE_SIGN_IN_NOTES.minimaxCode,
  isAuthenticated(env) {
    const root = authDirectory(env);
    return !!root && sessionState(root) === "signed-in";
  },
});
