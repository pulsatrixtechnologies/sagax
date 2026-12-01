/** The version engines.lock.json pins for an npm engine id, when present. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

type LockEngine = { id: string; kind?: string; version?: string };

let cached: Map<string, string> | null = null;

function loadPins(): Map<string, string> {
  if (cached) return cached;
  const pins = new Map<string, string>();
  try {
    const path = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "engines.lock.json");
    const lock = JSON.parse(readFileSync(path, "utf8")) as { engines?: LockEngine[] };
    for (const engine of lock.engines ?? []) {
      if (engine.kind === "npm" && typeof engine.id === "string" && typeof engine.version === "string") {
        pins.set(engine.id, engine.version);
      }
    }
  } catch {
    // Desktop / source checkout without a readable lock: no pin.
  }
  cached = pins;
  return pins;
}

/** Test hook. */
export function resetPinnedNpmVersionsForTests(): void {
  cached = null;
}

export function pinnedNpmVersion(id: string): string | undefined {
  return loadPins().get(id);
}
