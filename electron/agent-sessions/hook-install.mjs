import { randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const STANDARD = ["SessionStart", "UserPromptSubmit", "Stop", "SessionEnd"];
const MARKER = "sagax-agent-session-hook";
export const launcherPath = (dir, platform) => join(dir, MARKER + (platform === "win32" ? ".cmd" : ".sh"));
const installed = (entry) => entry?.type === "command" && (
  entry.command?.includes?.(MARKER) || entry.command_windows?.includes?.(MARKER)
);

export function agentHookFiles(home, env) {
  return [
    { engine: "claude", file: join(env.CLAUDE_CONFIG_DIR || join(home, ".claude"), "settings.json"), events: STANDARD },
    { engine: "codex", file: join(env.CODEX_HOME || join(home, ".codex"), "hooks.json"), events: STANDARD },
    { engine: "gemini", file: join(env.GEMINI_CLI_HOME || home, ".gemini", "settings.json"), events: ["SessionStart", "BeforeAgent", "AfterAgent", "SessionEnd"] },
    { engine: "qwen", file: join(home, ".qwen", "settings.json"), events: STANDARD },
    { engine: "cursor", file: join(home, ".cursor", "hooks.json"), events: ["sessionStart", "stop", "afterAgentResponse", "sessionEnd"], flat: true },
  ];
}

const posix = (text) => "'" + text.replaceAll("'", "'\\''") + "'";
const ps = (text) => "'" + text.replaceAll("'", "''") + "'";
const cmd = (text) => '"' + text.replaceAll("%", "%%") + '"';

export function hookLauncher(executable, script, endpoint, platform) {
  if (platform === "win32") {
    return [
      "@echo off",
      "setlocal DisableDelayedExpansion",
      `if not exist ${cmd(executable)} exit /b 0`,
      `if not exist ${cmd(endpoint)} exit /b 0`,
      "set ELECTRON_RUN_AS_NODE=1",
      "set NODE_OPTIONS=",
      `${cmd(executable)} ${cmd(script)} "%~1" ${cmd(endpoint)}`,
      "exit /b 0",
      "",
    ].join("\r\n");
  }
  return [
    "#!/bin/sh",
    `[ -x ${posix(executable)} ] && [ -r ${posix(endpoint)} ] || exit 0`,
    `exec env -u NODE_OPTIONS ELECTRON_RUN_AS_NODE=1 ${posix(executable)} ${posix(script)} "$1" ${posix(endpoint)}`,
    "",
  ].join("\n");
}

export async function atomicHookFile(file, contents, mode = 0o600) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, contents, { mode, flag: "wx" });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

function removeManagedHooks(config) {
  for (const [event, groups] of Object.entries(config.hooks)) {
    if (!Array.isArray(groups)) continue;
    config.hooks[event] = groups.flatMap(group => {
      if (installed(group)) return [];
      if (!Array.isArray(group?.hooks) || !group.hooks.some(installed)) return [group];
      const hooks = group.hooks.filter(entry => !installed(entry));
      return hooks.length ? [{ ...group, hooks }] : [];
    });
    if (!config.hooks[event].length && groups.length) delete config.hooks[event];
  }
}

export function launcherCommand(launcher, engine, platform) {
  if (platform === "win32") return `cmd.exe /d /c if exist "${launcher.replaceAll("\\", "/")}" "${launcher.replaceAll("\\", "/")}" ${engine}`;
  return `if [ -r ${posix(launcher)} ]; then sh ${posix(launcher)} ${engine}; fi`;
}

async function updateEngine(spec, launcher, enabled, platform) {
  const file = await realpath(spec.file).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return spec.file;
  });
  const raw = await readFile(file, "utf8").catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (raw === null && !enabled) return;
  const config = JSON.parse(raw?.replace(/^\uFEFF/, "") ?? "{}");
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("Invalid engine settings.");
  const before = JSON.stringify(config);
  const hadHooks = Object.hasOwn(config, "hooks");
  config.hooks ??= {};
  if (typeof config.hooks !== "object" || Array.isArray(config.hooks)) throw new Error("Invalid hook settings.");
  removeManagedHooks(config);
  if (enabled) {
    const command = launcherCommand(launcher, spec.engine, platform);
    const hook = { type: "command", command, timeout: spec.engine === "gemini" ? 5000 : 5 };
    if (platform === "win32" && spec.engine === "codex") hook.command_windows = `if (Test-Path -LiteralPath ${ps(launcher)}) { & ${ps(launcher)} ${spec.engine} }`;
    if (spec.flat) config.version ??= 1;
    for (const event of spec.events) {
      const handler = spec.engine === "codex" && event === "SessionEnd" ? { ...hook, timeout: 3 } : hook;
      (config.hooks[event] ??= []).push(spec.flat ? handler : { hooks: [handler] });
    }
  }
  if ((!hadHooks || !enabled) && !Object.keys(config.hooks).length) delete config.hooks;
  if (JSON.stringify(config) === before) return;
  if (!enabled && !Object.keys(config).length && spec.engine === "codex") await rm(file, { force: true });
  else await atomicHookFile(file, JSON.stringify(config, null, 2) + "\n");
}

export async function updateAgentHooks({ home, env, dir, executable, script, endpointFile, platform, enabled }) {
  const launcher = launcherPath(dir, platform);
  if (enabled) await atomicHookFile(launcher, hookLauncher(executable, script, endpointFile, platform));
  const files = agentHookFiles(home, env);
  const results = await Promise.allSettled(files.map(spec => updateEngine(spec, launcher, enabled, platform)));
  if (!enabled) await rm(launcher, { force: true });
  return results.flatMap((result, index) => result.status === "rejected" ? [files[index].engine] : []);
}
