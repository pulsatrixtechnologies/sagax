// Every value below is fake test data.
import { describe, expect, it } from "vitest";

import type { VaultFillField } from "../../shared/credential-vault.ts";
import { localSecretProvider, onePasswordSecretProvider, secretProviderFor } from "./providers.ts";
import type { VaultSecretFields, VaultSecretRef } from "./providers.ts";

const REFAPI = { via: "cli" as const, vaultId: "vlt1", itemId: "aaaa1111" };

function fields(over: Partial<VaultSecretFields> = {}): VaultSecretFields {
  return { username: "ada@example.test", password: "fake-Pa55word-for-tests", apiKey: "fake-api-key", ...over };
}

const read = async (ref: VaultSecretRef, field: VaultFillField) => { void ref; void field; return null; };

describe("secret providers", () => {
  it("the local provider reads the fields saved on the item and never says unavailable", async () => {
    const provider = localSecretProvider();
    expect(provider.source).toBe("local");
    expect(provider.writable).toBe(true);
    expect(provider.commandVisible).toBe(true);
    expect(await provider.readField({ item: fields(), field: "password" })).toEqual({ ok: true, value: "fake-Pa55word-for-tests" });
    expect(await provider.readField({ item: fields(), field: "username" })).toEqual({ ok: true, value: "ada@example.test" });
    expect(await provider.readField({ item: fields(), field: "apiKey" })).toEqual({ ok: true, value: "fake-api-key" });
    // A field the local document does not hold (a computed code) is simply empty.
    expect(await provider.readField({ item: fields(), field: "totp" })).toEqual({ ok: true, value: null });
  });

  it("the 1Password provider reads through the injected reader and reports what went wrong", async () => {
    const provider = onePasswordSecretProvider(async (ref, field) => {
      expect(ref).toEqual(REFAPI);
      expect(field).toBe("apiKey");
      return "fake-op-key";
    });
    expect(provider.source).toBe("1password");
    expect(provider.writable).toBe(false);
    expect(provider.commandVisible).toBe(false);
    expect(await provider.readField({ item: fields({ onePassword: REFAPI }), field: "apiKey" })).toEqual({ ok: true, value: "fake-op-key" });
    // No reader on this computer: unavailable, distinct from a failed read.
    expect(await onePasswordSecretProvider(undefined).readField({ item: fields({ onePassword: REFAPI }), field: "password" })).toEqual({ ok: false, reason: "unavailable" });
    // A reader that throws: an error, not a value.
    const throwing = onePasswordSecretProvider(async () => { throw new Error("nope"); });
    expect(await throwing.readField({ item: fields({ onePassword: REFAPI }), field: "password" })).toEqual({ ok: false, reason: "error" });
    // The reader answers with nothing saved there.
    expect(await onePasswordSecretProvider(read).readField({ item: fields({ onePassword: REFAPI }), field: "password" })).toEqual({ ok: true, value: null });
    // An item with no reference of its own has nothing to read.
    expect(await onePasswordSecretProvider(read).readField({ item: fields(), field: "password" })).toEqual({ ok: false, reason: "unavailable" });
  });

  it("secretProviderFor picks the provider of the item's source", () => {
    const reader = async () => null;
    expect(secretProviderFor("local").source).toBe("local");
    expect(secretProviderFor("1password", reader).source).toBe("1password");
  });
});