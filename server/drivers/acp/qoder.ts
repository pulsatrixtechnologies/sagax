import { existsSync } from "node:fs";
import { join } from "node:path";
import { ENGINE_SIGN_IN_NOTES } from "../../../shared/engine-sign-in-words.ts";
import { codingAgent } from "./coding-agent.ts";

export const QoderAgentDriver = codingAgent({
  driverKind: "qoderAgent",
  displayName: "Qoder",
  cli: "qodercli",
  argument: "--acp",
  packageName: "@qoder-ai/qodercli",
  mode: "mode",
  fullMode: "yolo",
  loginNote: ENGINE_SIGN_IN_NOTES.qoder,
  isAuthenticated(env) {
    const home = env.QODER_CLI_HOME || env.HOME || env.USERPROFILE;
    const root = env.QODER_CONFIG_DIR || (home && join(home, ".qoder"));
    return !!root && existsSync(join(root, ".auth", "user"));
  },
});
