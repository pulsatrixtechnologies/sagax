import { refusalCode, refusalReason } from "../../shared/plan-refusal.ts";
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

type Provider = "Claude" | "Codex" | "Grok";

function refusal(provider: Provider, status: number, body: unknown, json: boolean): PlanFailure {
  const record = (value: unknown) => value && typeof value === "object" ? value as Record<string, unknown> : {};
  const root = record(body);
  const error = record(root.error);
  const code = [error.code, root.code, root.error_code, root.error, error.type, root.type]
    .map(refusalCode).find(Boolean);
  const reconnect = status === 401 || (code && refusalReason(code) === "signin") ||
    [error.message, root.message, root.error_description, root.detail, root.error, body].some(value =>
      typeof value === "string" && /\b(?:(?:access token|session) (?:has |is )?expired|please sign in again|authentication required)\b/i.test(value));
  const fields = ["error", "code", "type", "message", "error_code", "error_description", "detail"];
  const shape = [...fields.filter(key => Object.hasOwn(root, key)),
    ...fields.filter(key => Object.hasOwn(error, key)).map(key => "error." + key)];
  console.warn("[plan-usage] %s HTTP %d %s %s %s", provider, status, code ?? "unknown", json ? "JSON" : "non-JSON", shape.join(","));
  return { kind: "http", status, ...(code ? { code } : {}), reconnect };
}

export async function fetchJson(
  fetchImpl: PlanFetch,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  provider: Provider,
): Promise<HttpResult> {
  try {
    const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    let text = "";
    try {
      text = await response.text();
    } catch {
      text = "";
    }
    let json = false;
    let body: unknown = null;
    if (text.trim()) {
      try {
        body = JSON.parse(text) as unknown;
        json = true;
      } catch {
        body = null;
      }
    }
    if (!response.ok) return { status: response.status, ok: false, body: null, failure: refusal(provider, response.status, json ? body : text, json) };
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
