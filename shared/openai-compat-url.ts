// OpenAI-compatible base URL: the driver appends /chat/completions and
// /models itself. A pasted full endpoint (".../v1/chat/completions") must
// be kept as its base at save and at call (2026-11-05, #2022). Cohere's
// public API serves OpenAI compatibility on /compatibility/v1; a private
// Cohere deployment serves it on /v1 (its /compatibility/v1 is 404,
// #2054). Either base is left alone.

const ENDPOINT_SUFFIX = /\/(?:chat\/completions|completions|responses|models)\/*$/iu;

/** Drop a trailing chat/completions (or completions / responses / models)
 * path segment and any trailing slashes. Shared by save-time and call-time
 * normalization. */
export function stripOpenAiEndpointSuffix(url: string): string {
  return url.trim().replace(/\/+$/u, "").replace(ENDPOINT_SUFFIX, "").replace(/\/+$/u, "");
}

/** The port a scheme uses when the URL leaves one out. */
const DEFAULT_PORT: Record<string, string> = { "http:": "80", "https:": "443" };

/** One spelling of the server a base URL names: scheme, host, the port its
 * scheme implies when the URL writes none, and its path with no trailing
 * slash. A host typed in another case, or a port written out, is the same
 * server. Text `URL` cannot read keeps itself, lower-cased. */
function serverAddress(url: string): string {
  const base = stripOpenAiEndpointSuffix(url);
  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    return base.toLowerCase();
  }
  const port = parsed.port || DEFAULT_PORT[parsed.protocol] || "";
  const path = parsed.pathname.replace(/\/+$/u, "");
  return `${parsed.protocol}//${parsed.hostname.toLowerCase()}:${port}${path}`;
}

/** Whether a connection sits at the workspace's own OpenAI-compatible server,
 * or names no address of its own. Only that one may inherit the workspace's
 * pinned model and provider: another server cannot serve them, and a model
 * the person added at its own address would be read against the wrong
 * upstream. */
export function atWorkspaceServer(url: unknown, workspaceUrl: string | undefined): boolean {
  if (typeof url !== "string" || !url.trim()) return true;
  return serverAddress(url) === serverAddress(workspaceUrl || "https://openrouter.ai/api/v1");
}

/** The workspace defaults a connection inherits. The pinned model and provider
 * belong to the workspace server itself: a connection added at its own address
 * keeps the models it serves. The URL stays shared, it is the address to fall
 * back on when the connection names none. */
export function workspaceDefaultEntries<T>(defaults: Record<string, T>, url: unknown, workspaceUrl: string | undefined): [string, T][] {
  const workspaceServer = atWorkspaceServer(url, workspaceUrl);
  return Object.entries(defaults).filter(([key]) => key === "url" || workspaceServer);
}
