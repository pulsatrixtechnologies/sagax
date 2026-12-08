import { readFile, rm } from "node:fs/promises";
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { startSessionChannel } from "./channel.mjs";
import { atomicHookFile, launcherPath, updateAgentHooks } from "./hook-install.mjs";
import { updateEngineExtensions, updateKimiHooks } from "./engine-extensions.mjs";
import { runningClaudeSessions } from "./running-sessions.mjs";

export async function configureAgentSessionHooks(options) {
  const { home, dir, platform, enabled } = options;
  const [failures, extensionFailures, kimiFailures] = await Promise.all([
    updateAgentHooks(options),
    updateEngineExtensions(options),
    updateKimiHooks(home, launcherPath(dir, platform), platform, enabled).then(() => [], () => ["kimi"]),
  ]);
  return [...failures, ...extensionFailures, ...kimiFailures];
}

const MAX_KNOWN = 500;

/** The opaque IDs of the sessions whose hooks spoke on this computer, kept
 * across restarts so a running one is listed again (#6550). */
export function knownSessions(file) {
  const ids = new Set();
  let saving = Promise.resolve();
  let queued = false;
  return {
    async load() {
      const saved = await readFile(file, "utf8").then(JSON.parse, () => []);
      for (const id of Array.isArray(saved) ? saved.slice(-MAX_KNOWN) : []) if (/^[a-f0-9]{32}$/.test(id)) ids.add(id);
    },
    has: (id) => ids.has(id),
    add(id) {
      if (ids.has(id)) return;
      ids.add(id);
      if (ids.size > MAX_KNOWN) ids.delete(ids.values().next().value);
      if (queued) return;
      queued = true;
      saving = saving.then(() => {
        queued = false;
        return atomicHookFile(file, JSON.stringify([...ids]));
      }).catch(() => {});
    },
    async clear() {
      ids.clear();
      await saving;
      await rm(file, { force: true });
    },
    saved: () => saving,
  };
}

export function createAgentSessions({ dir, home, executable, script, env = process.env, platform = process.platform, changed, running }) {
  const endpointFile = join(dir, "hook-endpoint.json");
  const preference = join(dir, "preference.json");
  const known = knownSessions(join(dir, "known-sessions.json"));
  const listRunning = running ?? runningClaudeSessions({ home, env, platform });
  let status = { enabled: true, failures: [] };
  let channel = null;
  let pending = Promise.resolve();
  let initialized = false;

  async function apply(enabled) {
    if (enabled && !channel) {
      await known.load();
      channel = await startSessionChannel({ known, running: listRunning });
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
      await known.clear();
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
        // An older app stored {enabled}. Coding sessions follow Execution on
        // this computer, so a stored off, or a file that does not parse, does
        // not turn the channel off (M-20261207-080).
        const saved = await readFile(preference, "utf8").catch(() => "");
        if (saved) { try { JSON.parse(saved); } catch { /* ignored */ } }
        await apply(true);
        initialized = true;
      }
      return status;
    }),
    set: (enabled) => serialize(async () => {
      if (typeof enabled !== "boolean") throw new Error("Invalid coding sessions preference.");
      await atomicHookFile(preference, JSON.stringify({ enabled }));
      await apply(true);
      initialized = true;
      return status;
    }),
    endpoint: () => channel?.app ?? null,
    async operate(args, scope) {
      const live = channel;
      if (!live) throw new Error("Coding sessions are off on this computer.");
      if (args?.kind === "list") await live.refresh();
      return live.operate(args, scope);
    },
    known,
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
    script: app.isPackaged ? join(process.resourcesPath, "app.asar.unpacked", "electron", "agent-sessions", "hook-cli.mjs")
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
