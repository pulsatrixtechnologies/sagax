// The one-time code a site emails (upstream #5291), read from the mailbox
// the person bound to a login.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { vaultHandle } from "../../shared/credential-vault.ts";
import { CredentialVault, fillResolverFor, LOCAL_VAULT_PRINCIPAL } from "./credential-vault.ts";
import { mailCodesFor } from "./mail-codes.ts";

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });

function vaultWith(item: { name: string; mailFrom?: string }): { vault: CredentialVault; id: string } {
  const dir = mkdtempSync(join(tmpdir(), "sagax-mail-codes-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const vault = new CredentialVault(dir, () => ({ kind: "key", key: Buffer.alloc(32, 5) }));
  const saved = vault.create(LOCAL_VAULT_PRINCIPAL, { kind: "login", username: "me@example.test", domains: ["portal.example.test"], ...item });
  vault.grant(LOCAL_VAULT_PRINCIPAL, saved.id, { botId: "bot-a", mode: "always" });
  return { vault, id: saved.id };
}

describe("a one-time code read from a mailbox", () => {
  it("the reader only reads for an item that has a mailbox bound", async () => {
    const { vault, id } = vaultWith({ name: "Fake portal", mailFrom: "no-reply@portal.example.test" });
    const plain = vaultWith({ name: "No mailbox" });
    const reads: unknown[] = [];
    const mail = mailCodesFor(async (handle) => { reads.push(handle); return ["481920"]; }, (itemId) => vault.item(LOCAL_VAULT_PRINCIPAL, itemId))!;
    expect(await mail(vaultHandle(id))).toEqual(["481920"]);
    expect(await mail(vaultHandle(plain.id))).toEqual([]);
    expect(reads).toEqual([vaultHandle(id)]);
  });

  it("a login with no code of its own takes the one its mailbox holds", async () => {
    const { vault, id } = vaultWith({ name: "Fake portal", mailFrom: "Fake Portal <no-reply@portal.example.test>" });
    const reads: unknown[] = [];
    const access = fillResolverFor(vault, { principalId: LOCAL_VAULT_PRINCIPAL, botId: "bot-a", threadId: "t1" }, undefined, undefined, {
      readMailCodes: async (handle) => { reads.push(handle); return ["481920", "111111"]; },
    });
    const filled = await access.resolve({ handle: vaultHandle(id), field: "totp", pageUrl: "https://portal.example.test/verify" });
    expect(filled).toMatchObject({ ok: true, value: "481920" });
    // the mailbox itself stays in the vault: the listing carries only a flag
    expect(vault.list(LOCAL_VAULT_PRINCIPAL).find((row) => row.id === id)!.hasMail).toBe(true);
    expect(JSON.stringify(filled)).not.toContain("portal.example.test\"");
    expect(reads).toEqual([vaultHandle(id)]);
  });

  it("with no mailbox or no code in it, the fill says so and nothing is typed", async () => {
    const noMail = vaultWith({ name: "No mailbox" });
    const silentMail = vaultWith({ name: "Quiet mailbox", mailFrom: "no-reply@portal.example.test" });
    let reads = 0;
    const access = fillResolverFor(noMail.vault, { principalId: LOCAL_VAULT_PRINCIPAL, botId: "bot-a", threadId: "t1" }, undefined, undefined, { readMailCodes: async () => { reads++; return []; } });
    const empty = await access.resolve({ handle: vaultHandle(noMail.id), field: "totp", pageUrl: "https://portal.example.test/verify" });
    expect(empty).toMatchObject({ ok: false, code: "no_value" });
    expect(empty.ok === false && empty.message).toContain("one-time code");
    expect(reads).toBe(0);
    const quiet = fillResolverFor(silentMail.vault, { principalId: LOCAL_VAULT_PRINCIPAL, botId: "bot-a", threadId: "t1" }, undefined, undefined, { readMailCodes: async () => [] });
    const nothing = await quiet.resolve({ handle: vaultHandle(silentMail.id), field: "totp", pageUrl: "https://portal.example.test/verify" });
    expect(nothing).toMatchObject({ ok: false, code: "no_value" });
  });

  it("a mailbox address that is not an address is refused, and a real one is kept only as a flag", () => {
    const { vault } = vaultWith({ name: "Fake portal", mailFrom: "no-reply@portal.example.test" });
    expect(() => vault.update(LOCAL_VAULT_PRINCIPAL, vault.list(LOCAL_VAULT_PRINCIPAL)[0]!.id, { mailFrom: "not an address" })).toThrow(/mail address/i);
    const plain = vault.create(LOCAL_VAULT_PRINCIPAL, { kind: "login", name: "Plain login", domains: ["portal.example.test"] });
    expect(vault.list(LOCAL_VAULT_PRINCIPAL).find((row) => row.id === plain.id)!.hasMail).toBe(false);
    vault.update(LOCAL_VAULT_PRINCIPAL, plain.id, { mailFrom: null });
    expect(vault.list(LOCAL_VAULT_PRINCIPAL).find((row) => row.id === plain.id)!.hasMail).toBe(false);
  });
});
