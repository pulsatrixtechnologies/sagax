// The browser runtime's and computer's view of the credential vault for one
// turn (moved out of server/vault/credential-vault.ts unchanged, 2026-12-16:
// the fill resolver is the one path a granted bot's turn uses to reach a
// value, grant checks included; the vault file itself stays sealed-store only).
import { ORDER_CHECK_HOURS, trackingLine, type TrackingInput } from "../../shared/order-tracking.ts";
import { botVaultPrincipal, type VaultFillField } from "../../shared/credential-vault.ts";
import type { PurchaseCategory, PurchaseFlightLeg, PurchaseItem } from "../../shared/payment-vault.ts";
import type { SingleUseWallet } from "../../shared/single-use-card.ts";
import type { MailCodeReader } from "./mail-codes.ts";
import type { CredentialVault, FillResolution, OnePasswordFieldReader, PurchaseListing } from "./credential-vault.ts";

/** The browser runtime's view of the vault for one turn
 * (server/browser/browser-runtime.ts CredentialFillAccess): this person's vault, this
 * bot, this conversation. */
export function fillResolverFor(
  vault: CredentialVault,
  context: { principalId: string; botId: string; threadId: string },
  readOnePassword?: OnePasswordFieldReader,
  /** A purchase was asked or recorded: the conversation shows its card. */
  onPurchase?: (listing: PurchaseListing) => void,
  options: {
    /** 2026-10-29 (the maintainer: the bot's approval level is the only barrier): the
     * name the purchase is approved under when this turn runs in Full
     * ("Full access"), or null to show the card. */
    autoApprove?: () => string | null;
    /** An order was recorded or its tracking changed: when to check again
     * (hours), or 0 once delivered (server/order-follow-ups.ts). */
    onOrder?: (listing: PurchaseListing, checkAgainHours: number) => void;
    /** The codes a login's sender emails (server/vault/mail-codes.ts). */
    readMailCodes?: MailCodeReader;
    /** #8327: the refusal for a turn its trigger confines (botmailConfined,
     * server/mail/bot-inbound-mail.ts), or null: such a turn fills nothing
     * and no purchase is asked or approved for it, an Always grant included. */
    confined?: () => string | null;
  } = {},
): {
  resolve(request: { handle: string; field: VaultFillField; pageUrl: string; form?: string }): Promise<{ ok: true; value: string; label: string } | { ok: false; message: string; code: string }>;
  armed(): boolean;
  requestPurchase(input: PurchaseRequestInput): { ok: true; message: string } | { ok: false; message: string };
  recordPurchase(input: { pageUrl: string; orderRef?: string; total?: string; items?: PurchaseItem[]; flights?: PurchaseFlightLeg[]; tracking?: TrackingInput }): { ok: true; message: string } | { ok: false; message: string };
  updateTracking(input: { orderRef?: string; tracking: TrackingInput; checkAgainHours: number }): { ok: true; message: string } | { ok: false; message: string };
} {
  const teamPrincipal = botVaultPrincipal(context.botId);
  const labelOf = (resolved: Extract<FillResolution, { ok: true }>) =>
    resolved.item.source === "1password" ? "a 1Password login" : resolved.item.name;
  return {
    async resolve(request) {
      const refusal = options.confined?.();
      if (refusal) return { ok: false as const, code: "botmail_confined", message: refusal };
      // Team bot vault first (shared logins), then the person's own vault.
      const fromTeam = await vault.resolveForFill(teamPrincipal, { ...request, botId: context.botId, threadId: context.threadId }, readOnePassword, options.readMailCodes);
      if (fromTeam.ok) return { ok: true as const, value: fromTeam.value, label: labelOf(fromTeam) };
      if (fromTeam.code !== "unknown_item" && fromTeam.code !== "unavailable") {
        return { ok: false as const, message: fromTeam.message, code: fromTeam.code };
      }
      const resolved = await vault.resolveForFill(context.principalId, { ...request, botId: context.botId, threadId: context.threadId }, readOnePassword, options.readMailCodes);
      // a 1Password item's own title never reaches the bot (review of #954)
      return resolved.ok ? { ok: true as const, value: resolved.value, label: labelOf(resolved) } : { ok: false as const, message: resolved.message, code: resolved.code };
    },
    armed: () => vault.armed(context.principalId, context.botId, context.threadId) || vault.armed(teamPrincipal, context.botId, context.threadId),
    requestPurchase(input) {
      const refusal = options.confined?.();
      if (refusal) return { ok: false as const, message: refusal };
      try {
        const opened = vault.openPurchase(context.principalId, {
          botId: context.botId,
          threadId: context.threadId,
          pageUrl: input.pageUrl,
          amount: input.amount,
          currency: input.currency,
          ...(input.cardId ? { cardId: input.cardId } : {}),
          ...(input.wallet ? { wallet: input.wallet } : {}),
          ...(input.merchant ? { merchant: input.merchant } : {}),
          ...(input.addressId ? { addressId: input.addressId } : {}),
          ...(input.contactId ? { contactId: input.contactId } : {}),
          ...(input.items ? { items: input.items } : {}),
          ...(input.flights ? { flights: input.flights } : {}),
          ...(input.category ? { category: input.category } : {}),
        });
        if (!opened.already && opened.listing.status === "pending") {
          // Full, or the person's Always allow for this site (#2091):
          // approved at once, the card says by what; nothing else changes
          const level = options.autoApprove?.() ?? vault.standingPurchaseGrant(context.principalId, context.botId, input.pageUrl);
          if (level) {
            const answered = vault.answerPurchase(context.principalId, opened.listing.id, "once", level);
            notify(answered.listing);
            return { ok: true as const, message: answered.note };
          }
        }
        if (!opened.already) notify(opened.listing);
        return { ok: true as const, message: opened.note };
      } catch (error) {
        const message = error instanceof Error ? error.message : "The purchase could not be asked.";
        return { ok: false as const, message };
      }
    },
    recordPurchase(input) {
      try {
        const listing = vault.recordPurchase(context.principalId, { ...input, botId: context.botId, threadId: context.threadId });
        if (!listing) return { ok: false as const, message: "No approved purchase covers this page: nothing was recorded. A payment needs request_purchase first." };
        notify(listing);
        if (listing.tracking) order(listing, listing.tracking.step === "delivered" ? 0 : ORDER_CHECK_HOURS.default);
        const mismatch = listing.mismatch ? ` The confirmed total ${listing.receipt?.total} ${listing.currency} does not match the approved ${listing.amount}: tell the person plainly.` : "";
        return { ok: true as const, message: `Recorded: ${listing.merchant}, ${listing.amount} ${listing.currency}${listing.orderRef ? `, order ${listing.orderRef}` : ""}. The person sees the receipt in this conversation. Tell them it is done.${mismatch}` };
      } catch (error) {
        return { ok: false as const, message: error instanceof Error ? error.message : "The purchase could not be recorded." };
      }
    },
    updateTracking(input) {
      try {
        const listing = vault.updateTracking(context.principalId, { botId: context.botId, threadId: context.threadId, ...(input.orderRef ? { orderRef: input.orderRef } : {}), tracking: input.tracking });
        if (!listing?.tracking) {
          return { ok: false as const, message: input.orderRef ? `No order ${input.orderRef} recorded by you: nothing was updated. Pass the order number you gave record_purchase.` : "No order recorded in this conversation: nothing was updated. Pass order_ref, the order number you gave record_purchase." };
        }
        notify(listing);
        const delivered = listing.tracking.step === "delivered";
        order(listing, delivered ? 0 : input.checkAgainHours);
        return { ok: true as const, message: `Updated: ${listing.merchant}${listing.orderRef ? `, order ${listing.orderRef}` : ""}: ${trackingLine(listing.tracking)}. The card shows it.${delivered ? " Delivered: Sagax stops checking." : ` Sagax asks you to check again in ${input.checkAgainHours} h.`}` };
      } catch (error) {
        return { ok: false as const, message: error instanceof Error ? error.message : "The tracking could not be updated." };
      }
    },
  };
  function order(listing: PurchaseListing, hours: number): void {
    try {
      options.onOrder?.(listing, hours);
    } catch {
      // the follow-up is a convenience: the order itself stands
    }
  }
  function notify(listing: PurchaseListing): void {
    try {
      onPurchase?.(listing);
    } catch {
      // the card is a convenience: the purchase itself stands
    }
  }
}

export interface PurchaseRequestInput {
  pageUrl: string; amount: string; currency: string; cardId?: string; wallet?: SingleUseWallet;
  merchant?: string; addressId?: string; contactId?: string;
  items?: PurchaseItem[]; flights?: PurchaseFlightLeg[]; category?: PurchaseCategory;
}
