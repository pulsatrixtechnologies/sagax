// What a URL MCP server says when it refuses an HTTP request: the words in its JSON body (a JSON-RPC error, an OAuth
// error, a problem document), read within a small size and a short wait so a refusal never costs more than its status
// did, and the configured values those words must never repeat to a person or a model.
import { reportBackgroundError } from "../background-error.ts";

const ERROR_BODY_MAX_BYTES = 4_096;
const ERROR_BODY_TIMEOUT_MS = 1_000;
const SUPPORTED_SHOWN = 8;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const words = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);

/** The server's own words in a parsed error body, with the protocol revisions it says it supports. Kept as sent: the
 * caller hides what is configured or secret before it tidies and shows them. */
export function jsonErrorDetail(parsed: unknown): string | undefined {
  if (!isRecord(parsed)) return undefined;
  const said = isRecord(parsed.error) ? words(parsed.error.message) : undefined;
  if (!said) return words(parsed.error_description) ?? words(parsed.error) ?? words(parsed.detail) ?? words(parsed.message);
  const data = isRecord(parsed.error) ? parsed.error.data : undefined;
  const supported = isRecord(data) && Array.isArray(data.supported)
    ? data.supported.filter((entry): entry is string => typeof entry === "string" && !!entry.trim() && entry.length <= 40).slice(0, SUPPORTED_SHOWN).map((entry) => entry.trim())
    : [];
  return supported.length ? `${said} (supported: ${supported.join(", ")})` : said;
}

/** The JSON-RPC code in that same body, when it is a whole number. Kept beside the words so a caller can act on the
 * code without reading the language of the message. */
function jsonErrorCode(parsed: unknown): number | undefined {
  if (!isRecord(parsed) || !isRecord(parsed.error) || !Number.isSafeInteger(parsed.error.code)) return undefined;
  return parsed.error.code as number;
}

/** Reads the refusal's JSON body and returns its words and its JSON-RPC code, or nothing when it is not JSON, too big,
 * late or cancelled. Always lets go of the body. */
export async function readHttpErrorDetail(response: Response, signal?: AbortSignal): Promise<{ detail?: string; code?: number } | undefined> {
  const mime = (response.headers.get("content-type") ?? "").split(";", 1)[0]!.trim().toLowerCase();
  if ((mime !== "application/json" && !mime.endsWith("+json")) || signal?.aborted || !response.body) {
    void response.body?.cancel().catch(reportBackgroundError);
    return undefined;
  }
  const reader = response.body.getReader();
  let giveUp!: () => void;
  const gaveUp = new Promise<null>((resolve) => { giveUp = () => resolve(null); });
  const timer = setTimeout(giveUp, ERROR_BODY_TIMEOUT_MS);
  signal?.addEventListener("abort", giveUp, { once: true });
  const decoder = new TextDecoder();
  let text = "", bytes = 0;
  try {
    for (;;) {
      const next = await Promise.race([reader.read(), gaveUp]);
      if (!next) return undefined;
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > ERROR_BODY_MAX_BYTES) return undefined;
      text += decoder.decode(next.value, { stream: true });
    }
    const parsed: unknown = JSON.parse(text + decoder.decode());
    const detail = jsonErrorDetail(parsed);
    const code = jsonErrorCode(parsed);
    return detail === undefined && code === undefined ? undefined : { detail, code };
  } catch {
    return undefined; // not JSON after all, or the connection dropped: the status still stands
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", giveUp);
    void reader.cancel().catch(reportBackgroundError);
  }
}

/** Everything configured for a URL server that its error text must not echo: the address (whole, without its query,
 * its path, long path segments, query values), every header value (whole, the key after an authorization scheme, and
 * word by word) and any `more`. Empty text is left out; a short header is not. Longest first, so a value that holds
 * another is masked whole. */
export function configuredRemoteValues(spec: { url: string; headers: Record<string, string> }, more: ReadonlyArray<string | undefined> = []): string[] {
  const values = new Set<string>([spec.url]);
  try {
    const url = new URL(spec.url);
    values.add(url.href);
    values.add(`${url.origin}${url.pathname}`);
    if (url.pathname.length > 1) values.add(url.pathname);
    for (const segment of url.pathname.split("/")) if (segment.length >= 16) values.add(segment);
    for (const value of url.searchParams.values()) values.add(value);
  } catch { /* an address that does not parse is still masked whole */ }
  for (const value of Object.values(spec.headers)) {
    const trimmed = value.trim();
    values.add(trimmed);
    values.add(/^(?:bearer|basic|token|digest|apikey|api-key)\s+(.+)$/i.exec(trimmed)?.[1]?.trim() ?? "");
    for (const word of value.split(/\s+/)) if (word.length >= 8) values.add(word);
  }
  for (const value of more) if (value) values.add(value);
  return [...values].filter((value) => value.length > 0).sort((a, b) => b.length - a.length);
}
