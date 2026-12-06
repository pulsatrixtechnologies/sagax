import { readFile, rm } from "node:fs/promises";
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { startSessionChannel } from "./channel.mjs";
import { atomicHookFile, launcherPath, updateAgentHooks } from "./hook-install.mjs";
import { updateEngineExtensions, updateKimiHooks } from "./engine-extensions.mjs";

export async function configureAgentSessionHooks(options) {
  const { home, dir, platform, enabled } = options;
  const [failures, extensionFailures, kimiFailures] = await Promise.all([
    updateAgentHooks(options),
    updateEngineExtensions(options),
    updateKimiHooks(home, launcherPath(dir, platform), platform, enabled).then(() => [], () => ["kimi"]),
  ]);
  return [...failures, ...extensionFailures, ...kimiFailures];
}

export function createAgentSessions({ dir, home, executable, script, env = process.env, platform = process.platform, changed }) {
  const endpointFile = join(dir, "hook-endpoint.json");
  const preference = join(dir, "preference.json");
  let status = { enabled: true, failures: [] };
  let channel = null;
  let pending = Promise.resolve();
  let initialized = false;

  async function apply(enabled) {
    if (enabled && !channel) {
      channel = await startSessionChannel();
      try {
        await atomicHookFile(endpointFile, JSON.stringify(channel.hook));
      } catch (error) {
        channel.close();
        channel = null;
        throw error;
      }
    } else if (!enabled) {
      channel?.close();
      channel = null;
      await rm(endpointFile, { force: true });
    }
    changed?.(channel?.app ?? null);
    const failures = await configureAgentSessionHooks({ home, env, dir, executable, script, endpointFile, platform, enabled });
    status = { enabled, failures };
    return status;
  }

  function serialize(action) {
    const next = pending.then(action);
    pending = next.catch(() => {});
    return next;
  }

  return {
    start: () => serialize(async () => {
      if (!initialized) {
        const saved = await readFile(preference, "utf8").catch(error => {
          if (error.code !== "ENOENT") throw error;
          return "{}";
        });
        await apply(JSON.parse(saved).enabled !== false);
        initialized = true;
      }
      return status;
    }),
    set: (enabled) => serialize(async () => {
      if (typeof enabled !== "boolean") throw new Error("Invalid coding sessions preference.");
      await atomicHookFile(preference, JSON.stringify({ enabled }));
      await apply(enabled);
      initialized = true;
      return status;
    }),
    endpoint: () => channel?.app ?? null,
    operate(args, scope) {
      if (!channel) throw new Error("Coding sessions are off on this computer.");
      return channel.operate(args, scope);
    },
    close() {
      channel?.close();
      channel = null;
      try { rmSync(endpointFile, { force: true }); } catch { /* the listener is already closed */ }
    },
  };
}

export function desktopAgentSessions(app, server) {
  const controller = createAgentSessions({
    dir: join(app.getPath("userData"), "agent-sessions"),
    home: app.getPath("home"),
    executable: process.execPath,
    script: app.isPackaged ? join(process.resourcesPath, "agent-session-runtime", "electron", "agent-sessions", "hook-cli.mjs")
      : fileURLToPath(new URL("./hook-cli.mjs", import.meta.url)),
    changed: endpoint => server()?.postMessage({ type: "sagax:agent-sessions", endpoint }),
  });
  return {
    ...controller,
    publish(proc) { proc.postMessage({ type: "sagax:agent-sessions", endpoint: controller.endpoint() }); },
    registerIpc(ipcMain, desktopUiOnly) {
      ipcMain.handle("agent-sessions:status", desktopUiOnly("agent-sessions:status", () => controller.start()));
      ipcMain.handle("agent-sessions:set", desktopUiOnly("agent-sessions:set", (_event, enabled) => controller.set(enabled)));
    },
  };
}
