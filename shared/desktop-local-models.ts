import type { AnnouncedModels } from "./local-model-engines.ts";

// Loopback base URLs for models that run on the signed-in person's own
// computer. The organization server stores these only so that desktop can
// probe them. A solo server can also probe LAN addresses. A matching copy lives in
// electron/local-models.mjs because the desktop process cannot import this
// TypeScript module. Keep the two checks in step.

export const DESKTOP_HOST_ID = /^desk[a-z0-9]{3,24}$/;

/** The one sentence (src/locales) for « the use of this computer was refused »:
 * a declined Ask every time card, or a computer set to Never allow. The image,
 * the voice and the model proxy all say this key, never a wording of their own. */
export const COMPUTER_REFUSED_KEY = "localModels.computerRefused";

export interface LoopbackEndpoint {
  id: string;
  label: string;
  baseUrl: string;
}

/** Outcome of the desktop's last probe of one loopback server, for the
 * Settings panel so the owner can tell "listed", "running but empty",
 * "reachable but needs an API key" and "not responding" apart instead of a
 * single blank "nothing answered". It never gates the picker: only a server
 * that answered /v1/models with usable models becomes a selectable row. */
export type LoopbackProbeStatus = "answered" | "empty" | "needs_key" | "offline";

export interface LoopbackProbe {
  id: string;
  status: LoopbackProbeStatus;
}

export const LOOPBACK_PROBE_STATUSES: readonly LoopbackProbeStatus[] = ["answered", "empty", "needs_key", "offline"];

/** Suggested loopback servers. A host is published only after /v1/models answers. */
export const SEED_ENDPOINTS: readonly LoopbackEndpoint[] = [
  { id: "desk8002", label: "Splash", baseUrl: "http://127.0.0.1:8002/v1" },
  { id: "desk9337", label: "llama-server", baseUrl: "http://127.0.0.1:9337/v1" },
  { id: "desk9338", label: "Local server", baseUrl: "http://127.0.0.1:9338/v1" },
  { id: "desk8000", label: "Local server", baseUrl: "http://127.0.0.1:8000/v1" },
  { id: "desk11434", label: "Ollama", baseUrl: "http://127.0.0.1:11434/v1" },
  { id: "desk52415", label: "EXO", baseUrl: "http://127.0.0.1:52415/v1" },
  { id: "desk1234", label: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1" },
  { id: "desk8888", label: "Unsloth", baseUrl: "http://127.0.0.1:8888/v1" },
];

/** http://127.0.0.1 or http://localhost, explicit port, path exactly /v1. */
export function normalizeLoopbackBase(input: unknown): string | null {
  if (typeof input !== "string" || input.length === 0 || input.length > 200) return null;
  let url: URL;
  try { url = new URL(input); } catch { return null; }
  if (url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (host !== "127.0.0.1" && host !== "localhost") return null;
  if (url.username || url.password || url.search || url.hash) return null;
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (path !== "/v1") return null;
  if (!url.port || !/^[0-9]+$/.test(url.port)) return null;
  const port = Number(url.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return `http://${host}:${port}/v1`;
}

/** Ollama's usual port (D-20261215-026, LOT A): a computer probe endpoint
 * whose address sits on it is Ollama, wherever the person saved it. */
export const OLLAMA_DEFAULT_PORT = 11434;

/** True when this loopback endpoint's address is Ollama's usual port. */
export function isOllamaEndpoint(baseUrl: string): boolean {
  try { return new URL(baseUrl).port === String(OLLAMA_DEFAULT_PORT); } catch { return false; }
}

/** What the existing computer model probes say about Ollama (D-20261215-026,
 * LOT A), for the provider list (shared/provider-catalog.ts). No second probe:
 * the desktop's publications and a solo server's own probes, as they are. */
export interface OllamaProbe {
  /** The computer's endpoint ids whose address is Ollama's. The `host::model`
   * rows whose host part is one of these belong to the Ollama entry. */
  hostIds: readonly string[];
  /** True when a probe got an answer from one of them (its models listed).
   * False: an Ollama address is known and did not answer. */
  responded: boolean;
  /** What the endpoint's models announce besides chat, as the same probe
   * read it (local-model-catalog.ts readyMedia). Absent: nothing announced. */
  uses?: AnnouncedModels;
}

export function isDesktopHostId(id: string): boolean {
  return DESKTOP_HOST_ID.test(id);
}

/** A host id for an address this server probes itself (a solo server). */
export const OWN_HOST_ID = /^own[a-z0-9]{3,24}$/;

export function isOwnHostId(id: string): boolean {
  return OWN_HOST_ID.test(id);
}

/** A saved selection may still address a moved server by its former
 * instance id. Only the local endpoint appears in new choices. */
export function localServerAlias(config: unknown): string | undefined {
  const id = (config as { localEndpoint?: unknown } | null)?.localEndpoint;
  return typeof id === "string" && isOwnHostId(id) ? id : undefined;
}

/** Four decimal octets, no leading zero. The same shape a literal IPv4 has. */
function isIPv4Literal(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  return parts.every((part) => /^(?:0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255);
}

/**
 * A hostname on this machine or on this network. Browser-safe: no node:net.
 * A name such as 127.example.test is not loopback. RFC1918, a .local name
 * and an IPv6 local prefix match the chat rule for a server on this network.
 */
export function hostOnThisNetwork(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host === "::1") return true;
  if (isIPv4Literal(host) && host.startsWith("127.")) return true;
  if (host.endsWith(".local")) return true;
  if (isIPv4Literal(host) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(host)) return true;
  return false;
}

/**
 * http, an explicit port, path exactly /v1.
 * Loopback (127.0.0.1, localhost, ::1) always. An address on this network
 * only when `lan` is set (a solo server). https and any other host are refused.
 */
export function normalizeEndpointBase(input: unknown, lan = false): string | null {
  if (typeof input !== "string" || input.length === 0 || input.length > 200) return null;
  let url: URL;
  try { url = new URL(input); } catch { return null; }
  if (url.protocol !== "http:") return null;
  if (url.username || url.password || url.search || url.hash) return null;
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (path !== "/v1") return null;
  if (!url.port || !/^[0-9]+$/.test(url.port)) return null;
  const port = Number(url.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  const bare = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const loopback = bare === "127.0.0.1" || bare === "localhost" || bare === "::1";
  if (!loopback && !(lan && hostOnThisNetwork(bare))) return null;
  const shown = bare.includes(":") ? `[${bare}]` : bare;
  return `http://${shown}:${port}/v1`;
}
