// What a person or their desktop sends about local model servers, checked
// before it is kept (server/desktop/desktop-local-models.ts). No state.
import { randomBytes } from "node:crypto";

import { isDesktopHostId, LOOPBACK_PROBE_STATUSES, normalizeEndpointBase, normalizeLoopbackBase, type LoopbackEndpoint, type LoopbackProbe, type LoopbackProbeStatus } from "../../shared/desktop-local-models.ts";
import { cleanLabel } from "./local-model-catalog.ts";

export const INVALID_BASE = "Use http://127.0.0.1 or http://localhost, and a path ending in /v1.";
export const INVALID_SOLO = "Use http://127.0.0.1, http://localhost, or an address on this network, and a path ending in /v1.";

/** Validate the optional per-endpoint probe list a desktop publishes for the
 * Settings panel. `undefined` means an older desktop that sends none (leave
 * the stored probes untouched elsewhere). Only ids the person still keeps are
 * kept; an unknown status fails the whole catalog. */
export function parseProbes(value: unknown, endpoints: readonly LoopbackEndpoint[]): LoopbackProbe[] | null | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 20) return null;
  const allowed = new Set(endpoints.map((row) => row.id));
  const seen = new Set<string>();
  const out: LoopbackProbe[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const row = item as Record<string, unknown>;
    if (Object.keys(row).some((name) => name !== "id" && name !== "status")) return null;
    if (typeof row.id !== "string" || typeof row.status !== "string") return null;
    if (!LOOPBACK_PROBE_STATUSES.includes(row.status as LoopbackProbeStatus)) return null;
    if (!allowed.has(row.id) || seen.has(row.id)) continue;
    seen.add(row.id);
    out.push({ id: row.id, status: row.status as LoopbackProbeStatus });
  }
  return out;
}

export function assignEndpoints(items: unknown, lan = false): { ok: true; endpoints: LoopbackEndpoint[] } | { ok: false; error: string } {
  const refused = lan ? INVALID_SOLO : INVALID_BASE;
  if (!Array.isArray(items)) return { ok: false, error: refused };
  if (items.length > 20) return { ok: false, error: "At most 20 loopback servers." };
  const endpoints: LoopbackEndpoint[] = [];
  const seenUrl = new Set<string>();
  const usedId = new Set<string>();
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return { ok: false, error: refused };
    const record = item as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key !== "id" && key !== "label" && key !== "baseUrl") return { ok: false, error: refused };
    }
    const baseUrl = lan ? normalizeEndpointBase(record.baseUrl, true) : normalizeLoopbackBase(record.baseUrl);
    if (!baseUrl) return { ok: false, error: refused };
    if (seenUrl.has(baseUrl)) continue;
    seenUrl.add(baseUrl);
    let id = typeof record.id === "string" ? record.id.trim().toLowerCase() : "";
    if (!isDesktopHostId(id) || usedId.has(id)) id = `desku${randomBytes(4).toString("hex")}`;
    usedId.add(id);
    endpoints.push({ id, label: cleanLabel(record.label, `:${new URL(baseUrl).port}`), baseUrl });
  }
  return { ok: true, endpoints };
}

/** Write-only keys for endpoints in the saved list. null deletes. The secret is not returned. */
export function parseEndpointKeys(value: unknown, endpoints: readonly LoopbackEndpoint[]): Array<[string, string | null]> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > 20) return null;
  const allowed = new Set(endpoints.map((row) => row.id));
  const out: Array<[string, string | null]> = [];
  for (const [id, item] of entries) {
    if (!allowed.has(id)) return null;
    if (item === null) { out.push([id, null]); continue; }
    if (typeof item !== "string" || item.length < 1 || item.length > 500 || /[\r\n]/.test(item)) return null;
    out.push([id, item]);
  }
  return out;
}
