// The answer of a record card read that has no card (moved out of
// shared/record-cards.ts, which re-exports it).

/** What GET /api/me/records/:product/:kind/:id answers when there is no
 * card: the page says why in one sentence. The card reads at once whatever
 * the organization's Ask first rule (#4566); only a Refuse rule refuses. */
export const RECORD_CARD_STATES = [
  "sign_in", "no_access", "unknown", "not_connected", "busy", "down", "unavailable", "org_refused",
] as const;
export type RecordCardState = typeof RECORD_CARD_STATES[number];

export interface RecordCardMiss {
  state: RecordCardState;
  /** the console's code (a tooltip only) */
  code?: string;
  /** seconds, for `busy` */
  retryAfter?: number;
  /** the product's state, for `not_connected` (shared/person-products.ts ProductState) */
  productState?: string;
  /** for `no_access`: the vendor itself refused this read to the person's
   * account; their key works and only this read fails */
  by?: "vendor";
  /** the organization rule, for `org_refused` */
  rule?: { id: string; text: string };
}
