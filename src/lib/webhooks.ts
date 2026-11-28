import type { WebhookTrigger, WebhookTriggerInput } from "../../shared/webhooks";

/** Webhook wire shapes — triggers and delivery attempts as they ride the REST
 * snapshot and the `webhook` / `webhook.attempt` live frames — live in
 * shared/webhooks.ts now (part of the wire model); re-exported here so
 * existing client imports keep working. */
export type {
  WebhookTrigger,
  WebhookTriggerInput,
  WebhookVerificationSample,
  WebhookAttemptOutcome,
  WebhookAttempt,
  WebhookIngressStatus,
} from "../../shared/webhooks";

/** Returned once, when a token is created, regenerated or revealed. The URL
 * carries no secret: the token travels only in the Authorization header. */
export interface WebhookCredential {
  endpointUrl: string;
  token: string;
  /** `curl -X POST <url> -H "Authorization: Bearer <token>"` */
  command: string;
}

/** New local webhooks are ready to execute immediately. Editing an existing
 * webhook must preserve its current pause/verification state. */
export function webhookActivationDefaults(
  webhook?: Pick<WebhookTrigger, "enabled" | "verificationPending">,
): Pick<WebhookTriggerInput, "enabled" | "verificationPending"> {
  return {
    enabled: webhook?.enabled ?? true,
    verificationPending: webhook?.verificationPending ?? false,
  };
}

/** Matches the server's DEFAULT_MAX_PENDING_RUNS and MAX_PENDING_RUNS_LIMIT. */
export const WEBHOOK_DEFAULT_MAX_PENDING_RUNS = 3;
export const WEBHOOK_MAX_PENDING_RUNS_LIMIT = 50;

/** The "Unfinished tasks at once" field: blank means the default (`null`),
 * a whole number 1–50 is that limit, and anything else is `undefined` so the
 * editor can say what is wrong instead of sending it. */
export function webhookMaxPendingRunsInput(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (!/^\d+$/.test(trimmed)) return undefined;
  const value = Number(trimmed);
  return value >= 1 && value <= WEBHOOK_MAX_PENDING_RUNS_LIMIT ? value : undefined;
}

/** Text lines of `field=value` (or `field: value`) into a payload filter.
 * Blank clears it (`null`). A line without a separator is invalid (`undefined`). */
export function webhookPayloadFilterInput(text: string): Record<string, string> | null | undefined {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return null;
  const filter: Record<string, string> = {};
  for (const line of lines) {
    const match = /^([^=:]+)\s*[=:]\s*(.*)$/.exec(line);
    if (!match) return undefined;
    const field = match[1]!.trim();
    const value = match[2]!.trim();
    if (!field || !value) return undefined;
    filter[field] = value;
  }
  return Object.keys(filter).length ? filter : null;
}

/** The editor's text for a stored payload filter. */
export function webhookPayloadFilterText(filter: Record<string, string> | undefined): string {
  return Object.entries(filter ?? {}).map(([field, value]) => `${field}=${value}`).join("\n");
}
