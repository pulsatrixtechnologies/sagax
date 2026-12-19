/**
 * The credential card a bot shows when it needs a key, a custom secret, or
 * a saved product key. The server writes it and every client draws it.
 * The card never carries the secret value.
 */
import { CUSTOM_SECRET_TARGET, PRODUCT_KEY_TARGET, type CredentialTargetId, type SecretDelivery } from "./credential-request.ts";
import type { ProductCardReason } from "./person-products.ts";
import type { VaultLoginTarget, VaultRequestCardData } from "./credential-vault.ts";

export interface SecretRequestCardData {
  /** Fixed allowlisted credential id, never a config path; CUSTOM_SECRET_TARGET: a secret the bot names, kept off Settings.
   * vaultLogin: a bot asks to use a login from the credential vault
   * (shared/credential-vault.ts); the card carries `vault` and no field. */
  target: CredentialTargetId | VaultLoginTarget | typeof CUSTOM_SECRET_TARGET | typeof PRODUCT_KEY_TARGET;
  label: string;
  description: string;
  placeholder: string;
  helpUrl: string;
  /** A custom secret's use the person agrees to: "ref", Sagax's own tools swap it once; "file", a private workspace file for a day. */
  delivery?: SecretDelivery;
  /** Why the bot needs a custom secret (shown on the card). */
  reason?: string;
  /** When a custom secret was saved behind this card (ms); never the value. */
  savedAt?: number;
  /** Local VM target key when a file secret should land in that VM's workspace. */
  vm?: string;
  requestKey: string;
  phoneOperationId?: string;
  provided?: boolean;
  dismissed?: boolean;
  /** A newer request for the same credential replaced this card; it no
   * longer offers entry and cannot be provided or dismissed. */
  superseded?: boolean;
  resumed?: boolean;
  error?: string;
  /** target vaultLogin only: what the bot asked for and what the person chose. */
  vault?: VaultRequestCardData;
  /** target perspicaxProduct only (#4185): the product the key is for and
   * why the card was raised. The card holds no form: it reads the product's
   * current one from Perspicax when it draws. `for`: the person the card
   * was raised for (the bot's owner); any other viewer sees a folded line. */
  product?: { id: string; name: string; icon?: { domain: string }; reason: ProductCardReason; for?: string };
  /** target perspicaxProduct: the last save's test, never a value. */
  result?: { ok: boolean; code?: string; status?: number; at: number };
  /** Stop ended the turn this card paused: it offers no entry, and a key
   * saved afterwards is kept but continues nothing. */
  stopped?: boolean;
  /** Whose saved key a pick can use. Set on an organization server to the
   * turn's person, or "" when that person is unknown (a pick is refused).
   * Absent on one local vault, where the answering person is that vault. */
  savedFor?: string;
}
