import type { JsonValue } from "../shared/json.ts";
import { normalizeStored, storedAppConfigSchema, type AppConfig } from "./config.ts";

/** Path only. A reload must not repeat a schema message: it can carry a value. */
export function parseStoredConfigPath(value: JsonValue): { ok: true; config: AppConfig } | { ok: false; path: string } {
  const parsed = storedAppConfigSchema.safeParse(normalizeStored(value));
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path.map(String).join(".") ?? "";
    return { ok: false, path };
  }
  return { ok: true, config: parsed.data };
}
