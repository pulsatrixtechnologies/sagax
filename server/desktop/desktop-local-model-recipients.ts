// Who a person shares a local model with (server/desktop/desktop-local-models.ts).
import type { LocalModelRecipients } from "./desktop-local-models.ts";

const MAX_RECIPIENTS = 200;
const RECIPIENT_ID = /^[^\s\p{Cc}]{1,120}$/u;

/** A list of person or team ids, lower-cased, without doubles. Null when malformed. */
function parseRecipientIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_RECIPIENTS) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !RECIPIENT_ID.test(item.trim())) return null;
    const id = item.trim().toLowerCase();
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

export function parseRecipients(value: unknown): LocalModelRecipients | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((name) => name !== "people" && name !== "teams")) return null;
  const people = parseRecipientIds(record.people ?? []);
  const teams = parseRecipientIds(record.teams ?? []);
  return people && teams ? { people, teams } : null;
}
