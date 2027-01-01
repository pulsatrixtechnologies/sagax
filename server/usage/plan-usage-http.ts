import { maskValues, redactSecretsInText } from "../../shared/redact.ts";
import type { PlanFailure } from "./plan-usage-types.ts";

export interface PlanResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export type PlanFetch = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<PlanResponse>;

interface HttpResult {
  status: number;
  ok: boolean;
  body: unknown;
  /** Set when no HTTP answer came back (status 0). */
  failure?: PlanFailure;
}

function transportFailure(error: unknown): PlanFailure {
  const record = error && typeof error === "object" ? error as { name?: unknown; code?: unknown; cause?: unknown } : null;
  if (record?.name === "TimeoutError" || record?.name === "AbortError") return { kind: "timeout" };
  const cause = record?.cause && typeof record.cause === "object" ? record.cause as { code?: unknown; name?: unknown } : null;
  if (cause?.name === "TimeoutError" || cause?.name === "ConnectTimeoutError") return { kind: "timeout" };
  const raw = typeof cause?.code === "string" ? cause.code : typeof record?.code === "string" ? record.code : "";
  const code = /^[A-Z][A-Z0-9_]{1,40}$/.test(raw) ? raw : undefined;
  return code ? { kind: "network", code } : { kind: "network" };
}

/** Only the provider's public diagnostic fields cross the HTTP boundary.
 * Mask echoed request values before shortening a message or writing a log. */
function refusal(status: number, body: unknown, headers: Record<string, string>): PlanFailure {
  const record = (value: unknown) => value && typeof value === "object" ? value as Record<string, unknown> : {};
  const root = record(body);
  const error = record(root.error);
  const held = [...Object.values(headers), headers.Authorization?.replace(/^Bearer /i, "") ?? ""];
  const clean = (value: unknown) => {
    if (typeof value !== "string" && typeof value !== "number") return "";
    const text = String(value);
    if (text.length > 4096) return "";
    return redactSecretsInText(maskValues(text, held, "[…]"))
      .replace(/(?:https?:\/\/|www\.)\S+|\S+\?\S+=\S*|\S+@\S+/gi, "[…]")
      .replace(/\b(?:authorization|proxy-authorization|cookie|set-cookie|x-[\w-]+|[\w-]*(?:token|secret|password|api[_-]?key))["']?\s*[:=]\s*[^\r\n]*/gi, "[…]")
      .replace(/\b(?:bearer|basic|token)\s+\S+/gi, "[…]")
      .replace(/[\u202a-\u202e\u2066-\u2069]/g, "")
      .replace(/\s+/g, " ").trim().slice(0, 320);
  };
  const code = clean(error.code ?? root.code ?? error.type ?? root.error_code ?? root.type ?? (typeof root.error === "string" ? root.error : null));
  const message = clean(error.message ?? root.message ?? root.error_description ?? root.detail);
  const detail = [...new Set([code, message].filter(Boolean))].join(" · ");
  if (!detail) return { kind: "http", status };
  const reconnect = status === 401 || /^(?:invalid_token|token_expired|expired_token|invalid_grant|session_expired|unauthenticated|invalid_access_token)$/i.test(code)
    || /\b(?:(?:access token|session) (?:has |is )?expired|please sign in again|authentication required)\b/i.test(message);
  console.warn("[plan-usage] HTTP %d %s", status, detail);
  return { kind: "http", status, detail, reconnect };
}

export async function fetchJson(
  fetchImpl: PlanFetch,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<HttpResult> {
  try {
    const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    let text = "";
    try {
      text = await response.text();
    } catch {
      text = "";
    }
    let body: unknown = null;
    if (text.trim()) {
      try {
        body = JSON.parse(text) as unknown;
      } catch {
        body = null;
      }
    }
    if (!response.ok) return { status: response.status, ok: false, body: null, failure: refusal(response.status, body, headers) };
    return { status: response.status, ok: true, body };
  } catch (error) {
    return { status: 0, ok: false, body: null, failure: transportFailure(error) };
  }
}

/** The failure behind a result that brought no usable body. */
export function resultFailure(result: HttpResult): PlanFailure {
  if (result.failure) return result.failure;
  if (!result.ok) return { kind: "http", status: result.status };
  return { kind: "unexpected" };
}

/** A refused sign-in: the person signs in again (Connect). 403 is not one:
 * a scope or a plan refusal, reported as an error with its status. */
export function signInRefused(status: number): boolean {
  return status === 401;
}
