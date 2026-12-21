// GAP-5a (#9211): the person's local model downloads (GET and POST
// /api/me/local-models/pull), for the Local models page. The state is the
// shared transfer state the server keeps (server/desktop/local-model-transfers.ts).
import type { ModelDownload } from "../../shared/model-download";

export async function loadLocalModelTransfers(fetchImpl: typeof fetch = fetch): Promise<ModelDownload[]> {
  const response = await fetchImpl("/api/me/local-models/pull", { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) return [];
  const body = await response.json() as { transfers?: ModelDownload[] };
  return Array.isArray(body.transfers) ? body.transfers : [];
}

/** Start one download on this computer; null when the server refused it. */
export async function startLocalModelPull(
  input: { endpointId: string; model: string },
  fetchImpl: typeof fetch = fetch,
): Promise<ModelDownload | null> {
  const response = await fetchImpl("/api/me/local-models/pull", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) return null;
  const body = await response.json() as { transfer?: ModelDownload };
  return body.transfer ?? null;
}

/** A download still moving: what the page keeps polling. */
export function transferInFlight(transfer: ModelDownload): boolean {
  return transfer.phase === "transferring" || transfer.phase === "unobserved" || transfer.phase === "verifying";
}