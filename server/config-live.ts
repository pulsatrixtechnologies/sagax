/** Live call and cache keep-warm readers. Kept beside config so the config
 * file stays within its line pin. */
import type { LiveSettings } from "../shared/wire.ts";
import { DEFAULT_WINDOW_MINUTES } from "./cache-keepwarm.ts";

export const LIVE_IDLE_MINUTES_DEFAULT = 5;

/** The workspace keep-warm setting with its defaults filled in. On unless
 * the person turned it off (`enabled: false`). */
export function cacheKeepWarmSettings(cfg: { cacheKeepWarm?: { enabled?: boolean; windowMinutes?: number } | null }): { enabled: boolean; windowMinutes: number } {
  return { enabled: cfg.cacheKeepWarm?.enabled !== false, windowMinutes: cfg.cacheKeepWarm?.windowMinutes ?? DEFAULT_WINDOW_MINUTES };
}

/** Live calls stay off unless the server runs with SAGAX_LIVE_CALLS=1.
 * The product's own voice call engine is the call path. */
export function liveCallsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SAGAX_LIVE_CALLS === "1";
}

/** Live calls use the same OpenAI provider as the rest of the bot. */
export function liveCallKey(cfg: { openai?: { key?: string | null } | null }): string {
  return cfg.openai?.key?.trim() || "";
}

export function liveSettingsFor(cfg: {
  openai?: { key?: string | null } | null;
  live?: { voice?: string; readTypedReplies?: boolean; idleMinutes?: number } | null;
}, env: NodeJS.ProcessEnv = process.env): LiveSettings {
  const minutes = cfg.live?.idleMinutes;
  return {
    enabled: liveCallsEnabled(env),
    configured: Boolean(liveCallKey(cfg)),
    voice: cfg.live?.voice ?? "",
    readTypedReplies: cfg.live?.readTypedReplies ?? true,
    idleMinutes: Number.isInteger(minutes) && minutes! >= 1 && minutes! <= 60 ? minutes! : LIVE_IDLE_MINUTES_DEFAULT,
  };
}
