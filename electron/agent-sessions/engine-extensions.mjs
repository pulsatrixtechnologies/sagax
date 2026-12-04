import { readFile, rm } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { atomicHookFile, launcherCommand } from "./hook-install.mjs";

const MARKER = "sagax-coding-sessions";
const start = "# Sagax coding session hooks begin";
const end = "# Sagax coding session hooks end";

export async function updateKimiHooks(home, launcher, platform, enabled) {
  const file = join(home, ".kimi-code", "config.toml");
  const previous = await readFile(file, "utf8").catch(error => {
    if (error.code !== "ENOENT") throw error;
    return "";
  });
  const from = previous.indexOf(start + "\n");
  const to = from === -1 ? -1 : previous.indexOf(end + "\n", from);
  if (from !== -1 && to === -1) throw new Error("Incomplete managed Kimi hooks.");
  const kept = to === -1 ? previous : previous.slice(0, from) + previous.slice(to + end.length + 1);
  let next = kept;
  if (enabled) {
    if (/^\s*(?:\[hooks\]|hooks\s*=)/m.test(kept)) throw new Error("Unsupported Kimi hook configuration.");
    const command = JSON.stringify(launcherCommand(launcher, "kimi", platform));
    const events = ["SessionStart", "UserPromptSubmit", "Stop", "SessionEnd"];
    const hooks = events.map(event => `[[hooks]]\nevent = "${event}"\ncommand = ${command}\ntimeout = 5\n`).join("\n");
    next = kept + (kept && !kept.endsWith("\n") ? "\n" : "") + start + "\n" + hooks + end + "\n";
  }
  if (next !== previous) await atomicHookFile(file, next);
}

function pluginSpecs(home, env) {
  const opencode = env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : join(home, ".config");
  return [
    { engine: "pi", file: join(env.PI_CODING_AGENT_DIR || join(home, ".pi", "agent"), "extensions", MARKER + ".ts") },
    { engine: "opencode", file: join(opencode, "opencode", "plugins", MARKER + ".ts") },
  ];
}

export async function updateEngineExtensions({ home, env, script, endpointFile, enabled }) {
  const specs = pluginSpecs(home, env);
  const runtime = pathToFileURL(script).href;
  const plugins = new URL("./session-plugins.mjs", runtime).href;
  const results = await Promise.allSettled(specs.map(async ({ engine, file }) => {
    const marker = "// Managed by Sagax coding sessions.";
    const current = await readFile(file, "utf8").catch(error => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    if (current !== null && !current.startsWith(marker)) throw new Error("An extension already occupies this file.");
    if (!enabled) {
      if (current !== null) await rm(file, { force: true });
      return;
    }
    const contents = [
      marker,
      "export default async function sagaxCodingSessions(api) {",
      "  try {",
      `    const { installPlugin } = await import(${JSON.stringify(plugins)});`,
      `    const { runInstalledSessionHook } = await import(${JSON.stringify(runtime)});`,
      `    return installPlugin(${JSON.stringify(engine)}, api, (event) => runInstalledSessionHook(${JSON.stringify(engine)}, ${JSON.stringify(endpointFile)}, event));`,
      "  } catch { return {}; }",
      "}",
      "",
    ].join("\n");
    if (current !== contents) await atomicHookFile(file, contents);
  }));
  return results.flatMap((result, index) => result.status === "rejected" ? [specs[index].engine] : []);
}
