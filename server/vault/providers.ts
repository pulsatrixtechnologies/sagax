// The one seam through which the vault reads and writes secret values: the
// four direct accesses (resolveForFill, resolveForRequest, commandVariables,
// update) ask the provider of the item's source, so a value's origin never
// leaks into the callers. A refactor: nothing observable changes here; the
// 1Password provider sits behind the same interface as the sealed document.
// The linked password manager's own reads (reachability, listings) answer
// through VaultSecretManager below, so every vault read of a manager, values
// included, goes through this file.

import type { VaultFillField } from "../../shared/credential-vault.ts";

/** Where a vault item's secret value lives. */
export type VaultSecretSource = "local" | "1password";

/** The reference of a 1Password item (server/vault/credential-vault.ts). */
export interface VaultSecretRef {
  via: "cli" | "connect";
  vaultId: string;
  itemId: string;
}

/** The fields a provider can be asked for; anything else is simply empty. */
export interface VaultSecretFields {
  username?: string;
  password?: string;
  apiKey?: string;
  onePassword?: VaultSecretRef;
}

/** What one field read came to: a value (null when nothing is saved there),
 * a provider this computer cannot reach, or a read that failed. */
export type VaultSecretFieldRead =
  | { ok: true; value: string | null }
  | { ok: false; reason: "unavailable" | "error" };

export interface VaultSecretProvider {
  readonly source: VaultSecretSource;
  /** Values may be written back into the store (a 1Password item's values
   * change in 1Password, never in the vault's document). */
  readonly writable: boolean;
  /** Values may be exposed as command variables (a 1Password value is read
   * only at use, with 1Password's own approval). */
  readonly commandVisible: boolean;
  /** One field of the secret, read at use time. */
  readField(secret: { item: VaultSecretFields; field: VaultFillField }): Promise<VaultSecretFieldRead>;
}

/** The sealed local document (credential-vault.enc): the values sit on the
 * item itself and are always reachable. */
export function localSecretProvider(): VaultSecretProvider {
  return {
    source: "local",
    writable: true,
    commandVisible: true,
    async readField({ item, field }) {
      if (field === "username") return { ok: true, value: item.username ?? null };
      if (field === "password") return { ok: true, value: item.password ?? null };
      if (field === "apiKey") return { ok: true, value: item.apiKey ?? null };
      return { ok: true, value: null };
    },
  };
}

/** 1Password: the value is read at use time through the reader the host
 * injected for this call; without one, the read is unavailable, and a reader
 * that throws is an error, never a value. */
export function onePasswordSecretProvider(read: ((ref: VaultSecretRef, field: VaultFillField) => Promise<string | null>) | undefined): VaultSecretProvider {
  return {
    source: "1password",
    writable: false,
    commandVisible: false,
    async readField({ item, field }) {
      if (!read || !item.onePassword) return { ok: false, reason: "unavailable" };
      try {
        return { ok: true, value: await read(item.onePassword, field) };
      } catch {
        return { ok: false, reason: "error" };
      }
    },
  };
}

/** The provider that holds the values of items of this source. */
export function secretProviderFor(source: VaultSecretSource, readOnePassword?: (ref: VaultSecretRef, field: VaultFillField) => Promise<string | null>): VaultSecretProvider {
  return source === "1password" ? onePasswordSecretProvider(readOnePassword) : localSecretProvider();
}

/** Whether a linked password manager can be read right now, how (cli or
 * connect), and why not for Settings. The shape 1Password answers with. */
export interface VaultSecretManagerStatus {
  available: boolean;
  via?: "cli" | "connect";
  reason?: "absent" | "signed_out" | "organization" | "error";
}

/** One item of a linked password manager as the vault lists it: its name,
 * vault and sites, never a value. */
export interface VaultSecretManagerItem {
  id: string;
  vaultId: string;
  vaultName: string;
  title: string;
  category: string;
  domains: string[];
}

/** The reads of a linked password manager that are not one item's field:
 * reachability, the picker's whole list, one site's items for a request
 * card. The one interface every linked password manager answers through;
 * its values still leave only through VaultSecretProvider.readField, at use
 * time. The sealed local document has no manager: its items are the vault's
 * own, so its provider never implements this. */
export interface VaultSecretManager {
  status(force?: boolean): Promise<VaultSecretManagerStatus>;
  listItems(): Promise<VaultSecretManagerItem[]>;
  itemsForSite(domain: string, principalId?: string): Promise<VaultSecretManagerItem[]>;
}
