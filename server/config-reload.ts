import { parseJson } from "./schema.ts";
import type { JsonValue } from "../shared/json.ts";
import { PASS, type RouteHandler } from "./routes/table.ts";
import type { RequestAuth } from "./auth/request-auth.ts";

/** These change a running engine, a listener, or a sign-in rule. A reload
 * names them and leaves the live settings as they are. */
export const RESTART_SETTING_KEYS = new Set([
  "instances",
  "removedInstances",
  "browserEngine",
  "browserProfiles",
  "localVm",
  "vps",
  "box",
  "signIn",
  "cacheKeepWarm",
  "threads",
  "customDomain",
  "cliStartup",
  "mail",
]);

export type ReloadOk = { ok: true; applied: string[]; restart: string[] };
export type ReloadResult = ReloadOk | { ok: false; error: string };

/** Line and column only. The parser's own message can quote the file. */
export function jsonErrorLine(text: string, error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  const position = /position\s+(\d+)/i.exec(message);
  if (!position) return "not valid JSON";
  const index = Number(position[1]);
  let line = 1;
  let column = 1;
  const end = Math.min(index, text.length);
  for (let i = 0; i < end; i++) {
    if (text[i] === "\n") {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }
  return `not valid JSON at line ${line}, column ${column}`;
}

export function readConfigDocument(text: string): { ok: true; value: JsonValue } | { ok: false; error: string } {
  try {
    return { ok: true, value: parseJson(text) };
  } catch (error) {
    return { ok: false, error: jsonErrorLine(text, error) };
  }
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Copy the safe keys onto the live object. A bad document never reaches here,
 * so the previous settings stay. */
export function applyReloadedConfig(live: Record<string, unknown>, next: Record<string, unknown>): { applied: string[]; restart: string[] } {
  const applied: string[] = [];
  const restart: string[] = [];
  const keys = new Set([...Object.keys(live), ...Object.keys(next)]);
  for (const key of keys) {
    const changed = !sameJson(live[key], next[key]);
    if (RESTART_SETTING_KEYS.has(key)) {
      if (changed) restart.push(key);
      continue;
    }
    if (!changed) continue;
    if (Object.hasOwn(next, key)) live[key] = next[key];
    else delete live[key];
    applied.push(key);
  }
  return { applied, restart };
}

export function reloadConfigText(input: {
  text: string;
  live: Record<string, unknown>;
  parse: (value: JsonValue) => { ok: true; config: Record<string, unknown> } | { ok: false; path: string };
}): ReloadResult {
  const document = readConfigDocument(input.text);
  if (!document.ok) return document;
  const parsed = input.parse(document.value);
  if (!parsed.ok) {
    return { ok: false, error: parsed.path ? `${parsed.path}: that setting is not valid` : "that setting is not valid" };
  }
  const { applied, restart } = applyReloadedConfig(input.live, parsed.config);
  return { ok: true, applied, restart };
}

/** Missing file: say so and do not create it. */
export function reloadSettingsFile(input: {
  file: string;
  exists: (file: string) => boolean;
  read: (file: string) => string;
  live: Record<string, unknown>;
  parse: (value: JsonValue) => { ok: true; config: Record<string, unknown> } | { ok: false; path: string };
  forget?: () => void;
}): ReloadResult {
  if (!input.exists(input.file)) return { ok: false, error: "settings file is missing" };
  const result = reloadConfigText({ text: input.read(input.file), live: input.live, parse: input.parse });
  if (result.ok) input.forget?.();
  return result;
}

/** What a log line may say. Never the file, never a schema sentence. */
export function formatConfigReloadLog(result: ReloadResult): string {
  if (!result.ok) return `settings reload refused: ${result.error}`;
  const restart = result.restart.length ? `; restart required: ${result.restart.join(", ")}` : "";
  return `settings reloaded (${result.applied.length} applied${restart})`;
}

/** Headless POSIX reloads on SIGHUP. Windows has no such signal here. */
export function installConfigReloadSignal(input: {
  platform: string;
  on: (signal: "SIGHUP", listener: () => void) => void;
  log: (line: string) => void;
  reload: () => ReloadResult;
}): boolean {
  if (input.platform === "win32") return false;
  input.on("SIGHUP", () => {
    try {
      input.log(formatConfigReloadLog(input.reload()));
    } catch (error) {
      const name = error instanceof Error ? error.name : "Error";
      input.log(`settings reload failed: ${name}`);
    }
  });
  return true;
}

/** The menu reload and a headless SIGHUP share one read of the settings file. */
export function mountSettingsReload(input: {
  routes: { push: (handler: RouteHandler) => void };
  file: string;
  exists: (file: string) => boolean;
  read: (file: string) => string;
  live: Record<string, unknown>;
  parse: (value: JsonValue) => { ok: true; config: Record<string, unknown> } | { ok: false; path: string };
  forget: () => void;
  allow: (auth: RequestAuth) => boolean;
  platform: string;
  listen: (signal: "SIGHUP", listener: () => void) => void;
  log: (line: string) => void;
}): void {
  const reload = () => reloadSettingsFile({
    file: input.file,
    exists: input.exists,
    read: input.read,
    live: input.live,
    parse: input.parse,
    forget: input.forget,
  });
  input.routes.push(createConfigReloadRoute({ allow: input.allow, reload }));
  installConfigReloadSignal({ platform: input.platform, on: input.listen, log: input.log, reload });
}

export function createConfigReloadRoute(input: {
  allow: (auth: RequestAuth) => boolean;
  reload: () => ReloadResult;
}): RouteHandler {
  return async (ctx) => {
    if (ctx.path !== "/api/config/reload" || ctx.method !== "POST") return PASS;
    if (!input.allow(ctx.auth)) {
      ctx.json(ctx.res, 403, { error: "forbidden" });
      return;
    }
    const result = input.reload();
    ctx.json(ctx.res, result.ok ? 200 : 400, result);
  };
}
