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
    return { status: response.status, ok: response.ok, body };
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
