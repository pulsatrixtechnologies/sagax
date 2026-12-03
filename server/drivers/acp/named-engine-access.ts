import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { AcpSupport } from "./types.ts";

export function namedEngineAccess(credential: string, homeVariable?: "VIBE_HOME"): Pick<AcpSupport, "applyAccess" | "scopedCredentialEnv"> {
  return {
    scopedCredentialEnv: credential,
    applyAccess(env, access, instanceEnvironment) {
      if (access.via === "server") return;
      const home = access.engineHome;
      if (!home) return;
      mkdirSync(home, { recursive: true, mode: 0o700 });
      for (const key of Object.keys(env)) {
        if (key.toUpperCase() === credential) delete env[key];
      }
      env.HOME = home;
      env.USERPROFILE = home;
      env.XDG_CONFIG_HOME = join(home, "config");
      env.XDG_DATA_HOME = join(home, "data");
      env.XDG_STATE_HOME = join(home, "state");
      env.XDG_CACHE_HOME = join(home, "cache");
      if (homeVariable) env[homeVariable] = home;
      const key = access.via === "org-key" ? instanceEnvironment?.[credential]
        : access.via === "speaker-key" || access.via === "owner-key" ? access.environment?.[credential]
        : undefined;
      if (key?.trim()) env[credential] = key;
    },
  };
}
