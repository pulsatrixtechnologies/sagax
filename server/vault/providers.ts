// The one seam through which the vault reads and writes secret values: the
// four direct accesses (resolveForFill, resolveForRequest, commandVariables,
// update) ask the provider of the item's source, so a value's origin never
// leaks into the callers. A refactor: nothing observable changes here; the
// 1Password provider sits behind the same interface as the sealed document.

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