import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeOwnWrite } from "../atomic.ts";
import { forgetStoredConfig } from "../config.ts";
import { mountSettingsReload } from "../config-reload.ts";
import { parseStoredConfigPath } from "../config-stored-path.ts";

type SettingsReloadHost = Pick<Parameters<typeof mountSettingsReload>[0], "routes" | "live" | "allow">;

export function mountHostSettingsReload(dataDir: string, host: SettingsReloadHost): void {
  mountSettingsReload({
    ...host,
    file: join(dataDir, "config.json"),
    exists: existsSync,
    read: (file) => readFileSync(beforeOwnWrite(file), "utf8"),
    parse(value) {
      const parsed = parseStoredConfigPath(value);
      return parsed.ok ? { ok: true, config: { ...parsed.config } } : parsed;
    },
    forget: forgetStoredConfig,
    platform: process.platform,
    listen: (signal, listener) => process.on(signal, listener),
    log: (line) => console.log(line),
  });
}
