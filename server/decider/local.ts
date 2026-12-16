// A local decision model (#8129, D-20261215-035): a model that a local model
// server lists in /v1/models with the `systemone` capability, and that
// answers POST <api>/systemone with the request and the answer of Jev's API.
// The call and the strict reading of its answer are jev.ts's own
// (`askSystemOne`): nothing is copied here. The address and the key come
// from the installation's announced sources (sources.ts), never from a field
// somebody typed, so the address is a server the installation already talks
// to: one declared on it, or this computer's through the local model proxy.
import { askSystemOne } from "./jev.ts";
import type { BackendRequest, BackendResult, DeciderBackend } from "./types.ts";

/** `<api>/systemone` for an announced source's API base (which ends in /v1). */
export function localEndpoint(baseUrl?: string | null): URL | null {
  const root = baseUrl?.trim().replace(/\/+$/, "");
  if (!root) return null;
  let url: URL;
  try {
    url = new URL(`${root}/systemone`);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  return url.protocol === "http:" || url.protocol === "https:" ? url : null;
}

async function decide(request: BackendRequest): Promise<BackendResult> {
  const endpoint = localEndpoint(request.baseUrl);
  if (!endpoint || !request.model) return { ok: false, reason: "misconfigured" };
  return askSystemOne(endpoint, request, request.model);
}

export const localBackend: DeciderBackend = { id: "local", decide };
