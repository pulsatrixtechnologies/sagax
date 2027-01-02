// OAuth errors and public API codes only. A provider can put arbitrary text
// even in a code field. Return the dictionary key, never the original value.
const reasons = {
  invalid_token: "signin", token_expired: "signin", expired_token: "signin",
  invalid_grant: "signin", session_expired: "signin", unauthenticated: "signin",
  invalid_access_token: "signin", authentication_error: "signin", invalid_api_key: "signin",
  scope_missing: "permission", insufficient_scope: "permission", permission_denied: "permission",
  permission_error: "permission", access_denied: "permission", forbidden: "permission",
  insufficient_quota: "limit", usage_limit_reached: "limit", billing_error: "limit",
  rate_limit_error: "rate", rate_limit_exceeded: "rate", resource_exhausted: "rate",
  overloaded_error: "service", api_error: "service", server_error: "service",
  invalid_request_error: "request", not_found_error: "request", request_too_large: "request",
} as const;

export type RefusalCode = keyof typeof reasons;
export function refusalCode(value: unknown): RefusalCode | undefined {
  if (typeof value !== "string" || value.length > 64) return undefined;
  const key = value.toLowerCase();
  return Object.hasOwn(reasons, key) ? key as RefusalCode : undefined;
}
export const refusalReason = (code: RefusalCode) => reasons[code];
