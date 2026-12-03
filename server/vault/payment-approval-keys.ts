import { createHash } from "node:crypto";
import type { PurchaseFlightLeg, PurchaseItem } from "../../shared/payment-vault.ts";

/** The page and form a payment approval is used on: the page's address
 * without its query or fragment, and the form's identity the browser read
 * (its submit targets). */
export function paymentFormKey(pageUrl: string, form: string | undefined): string {
  let page = pageUrl;
  try {
    const url = new URL(pageUrl);
    page = `${url.origin}${url.pathname}`;
  } catch {
    // the raw address
  }
  return createHash("sha256").update(JSON.stringify([page, form ?? ""])).digest("hex");
}

/** The cart a purchase approval is bound to. */
export function cartKey(items: readonly PurchaseItem[] | undefined, flights: readonly PurchaseFlightLeg[] | undefined): string {
  return JSON.stringify([items ?? [], flights ?? []]);
}
