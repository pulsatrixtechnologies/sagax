// What an already paired phone reads at GET /api/companion/endpoints: the
// routes it may dial, and what it needs to seal a credential for this computer.
import { COMPANION_ENDPOINT_KINDS, MAX_COMPANION_ENDPOINTS, type CompanionEndpoint } from "./endpoints.ts";
import type { ProxyOptions } from "./proxy.ts";

type EndpointSnapshotSource = Pick<ProxyOptions, "serverName" | "endpoints" | "secretPublicKey">;

export interface CompanionEndpointSnapshot {
  serverName: string;
  endpoints: CompanionEndpoint[];
  /** What a phone needs to seal a credential for this computer: its own
   * identity here and the computer's public key. */
  secureEntry?: { deviceId: string; publicKey: string };
}

/** Reduce live endpoint metadata to the same tiny public shape returned at
 * pairing time. The hook is internal, but this still validates and caps it at
 * the network boundary so a future producer cannot accidentally publish an
 * extra field, path-bearing URL, or unbounded list. */
export const endpointSnapshot = (options: EndpointSnapshotSource, deviceId: string | undefined): CompanionEndpointSnapshot => {
  const endpoints: CompanionEndpoint[] = [];
  const seen = new Set<string>();
  for (const candidate of options.endpoints?.() ?? []) {
    if (endpoints.length >= MAX_COMPANION_ENDPOINTS) break;
    if (
      !candidate ||
      !COMPANION_ENDPOINT_KINDS.includes(candidate.kind) ||
      typeof candidate.url !== "string" ||
      !Number.isSafeInteger(candidate.priority) ||
      candidate.priority < 0 ||
      candidate.priority > 10_000 ||
      Buffer.byteLength(candidate.url) > 2_048
    ) {
      continue;
    }
    let parsed: URL;
    try {
      parsed = new URL(candidate.url);
    } catch {
      continue;
    }
    if (
      !["http:", "https:"].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password ||
      (parsed.pathname !== "" && parsed.pathname !== "/") ||
      parsed.search ||
      parsed.hash
    ) {
      continue;
    }
    const url = parsed.origin;
    if (seen.has(url)) continue;
    seen.add(url);
    endpoints.push({
      kind: candidate.kind,
      priority: candidate.priority,
      url,
    });
  }
  const publicKey = deviceId ? options.secretPublicKey?.() : null;
  return {
    serverName: [...options.serverName()].slice(0, 200).join(""),
    endpoints,
    ...(deviceId && publicKey ? { secureEntry: { deviceId, publicKey } } : {}),
  };
};
