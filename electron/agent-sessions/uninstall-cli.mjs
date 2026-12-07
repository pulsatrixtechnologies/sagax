import { rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { configureAgentSessionHooks } from "./controller.mjs";

const dir = process.argv[2];
if (dir) {
  const endpointFile = join(dir, "hook-endpoint.json");
  await rm(endpointFile, { force: true });
  await rm(join(dir, "known-sessions.json"), { force: true });
  await configureAgentSessionHooks({
    home: homedir(), env: process.env, dir, endpointFile, platform: process.platform, enabled: false,
    script: "",
  });
}
