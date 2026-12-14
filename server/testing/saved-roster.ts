import { registrySnapshot } from "../bots/bot-registry.ts";

// Tests inspect committed rows without taking ownership of pending Store writes.
// Keep the raw JSON shape for fixtures that add or remove legacy fields.
export function savedRoster(root: string): string {
  const bots = registrySnapshot(root);
  if (!bots) throw new Error("Expected a persisted bot registry");
  return JSON.stringify(bots);
}
