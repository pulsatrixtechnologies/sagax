// The one-time code a site emails (upstream #5291), read for the sender the
// person bound to a login; and the 1Password code that comes first when a
// login lives in 1Password (the mail is only its fallback).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { botVaultPrincipal, vaultHandle } from "../../shared/credential-vault.ts";
import { CredentialVault, fillResolverFor, LOCAL_VAULT_PRINCIPAL } from "./credential-vault.ts";
import { computerFillResolverFor, fillComputerField } from "../computer/computer-credential-fill.ts";
import { mailCodesFor, type MailCodeReader, type MailRequest } from "./mail-codes.ts";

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

describe("a one-time code read for the login's sender", () => {
  it("the reader only reads for an item that has a sender bound", async () => {
    const { vault, id } = vaultWith({ name: "Fake portal", mailFrom: "no-reply@portal.example.test" });
    const plain = vaultWith({ name: "No sender" });
    const reads: MailRequest[] = [];
    const mail = mailCodesFor(async (request) => { reads.push(request); return ["481920"]; }, (itemId) => vault.item(LOCAL_VAULT_PRINCIPAL, itemId))!;
    const asked = { handle: vaultHandle(id), since: 1_000, from: "no-reply@portal.example.test" };
    expect(await mail(asked)).toEqual(["481920"]);
    expect(await mail({ ...asked, handle: vaultHandle(plain.id) })).toEqual([]);
    expect(reads).toEqual([asked]);
  });

  it("a login with no code of its own takes the one its sender sent, with the sign-in's start", async () => {
    const { vault, id } = vaultWith({ name: "Fake portal", mailFrom: "Fake Portal <no-reply@portal.example.test>" });
    const reads: MailRequest[] = [];
    const access = fillResolverFor(vault, { principalId: LOCAL_VAULT_PRINCIPAL, botId: "bot-a", threadId: "t1" }, undefined, undefined, {
      readMailCodes: async (request) => { reads.push(request); return ["481920", "111111"]; },
    });
    const filled = await access.resolve({ handle: vaultHandle(id), field: "totp", pageUrl: "https://portal.example.test/verify" });
    expect(filled).toMatchObject({ ok: true, value: "481920" });
    // the sender stays in the vault: the listing carries only a flag
    expect(vault.list(LOCAL_VAULT_PRINCIPAL).find((row) => row.id === id)!.hasMail).toBe(true);
    expect(JSON.stringify(filled)).not.toContain("portal.example.test");
    expect(reads).toHaveLength(1);
    expect(reads[0]!.handle).toBe(vaultHandle(id));
    expect(reads[0]!.from).toBe("no-reply@portal.example.test");
    expect(reads[0]!.since).toBeGreaterThan(0);
  });

  it("with no sender or no code from it, the fill says so and nothing is typed", async () => {
    const noMail = vaultWith({ name: "No sender" });
    const silentMail = vaultWith({ name: "Quiet sender", mailFrom: "no-reply@portal.example.test" });
    let reads = 0;
    const access = fillResolverFor(noMail.vault, { principalId: LOCAL_VAULT_PRINCIPAL, botId: "bot-a", threadId: "t1" }, undefined, undefined, { readMailCodes: async () => { reads++; return []; } });
    const empty = await access.resolve({ handle: vaultHandle(noMail.id), field: "totp", pageUrl: "https://portal.example.test/verify" });
    expect(empty).toMatchObject({ ok: false, code: "no_value" });
    // a login with no sender never reads mail, and its refusal names no mailbox
    expect(empty.ok === false && empty.message).toBe(`"No sender" has no one-time code saved. Nothing was filled.`);
    expect(reads).toBe(0);
    const quiet = fillResolverFor(silentMail.vault, { principalId: LOCAL_VAULT_PRINCIPAL, botId: "bot-a", threadId: "t1" }, undefined, undefined, { readMailCodes: async () => [] });
    const nothing = await quiet.resolve({ handle: vaultHandle(silentMail.id), field: "totp", pageUrl: "https://portal.example.test/verify" });
    expect(nothing).toMatchObject({ ok: false, code: "no_value" });
    // a login with a sender: its refusal says no code came from its sender
    expect(nothing.ok === false && nothing.message).toBe(`"Quiet sender" has no one-time code (no code of its own, and none from its sender) saved. Nothing was filled.`);
  });

  // A login that lives in 1Password keeps its own code (D-20261128-013,
  // D-20261115-051): mail is only read when 1Password has none.
  const REF = { via: "cli" as const, vaultId: "fake-op-vault", itemId: "fake-op-item" };
  const OP_CODE = "204816";

  it("a 1Password login still gets its code, in the browser and on the computer", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-mail-codes-op-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const vault = new CredentialVault(dir, () => ({ kind: "key", key: Buffer.alloc(32, 5) }));
    const person = vault.create(LOCAL_VAULT_PRINCIPAL, { kind: "login", name: "1Password portal", username: "me@example.test", domains: ["portal.example.test"] }, { source: "1password", onePassword: REF });
    vault.grant(LOCAL_VAULT_PRINCIPAL, person.id, { botId: "bot-a", mode: "always" });
    const shared = vault.createForTeamBot("bot-a", { kind: "login", name: "Team 1Password portal", username: "team@example.test", domains: ["portal.example.test"] }, { source: "1password", onePassword: REF });
    vault.grant(botVaultPrincipal("bot-a"), shared.id, { botId: "bot-a", mode: "always" });
    const asked: string[] = [];
    const readOnePassword = async (ref: { itemId: string }) => { asked.push(`1password:${ref.itemId}`); return OP_CODE; };
    const mailbox: MailCodeReader = async () => { asked.push("mail"); return ["999999"]; };

    // Browser fill, the person's own vault: 1Password's code, mail untouched.
    const browser = fillResolverFor(vault, { principalId: LOCAL_VAULT_PRINCIPAL, botId: "bot-a", threadId: "t1" }, readOnePassword, undefined, { readMailCodes: mailbox });
    const filled = await browser.resolve({ handle: vaultHandle(person.id), field: "totp", pageUrl: "https://portal.example.test/verify" });
    expect(filled).toMatchObject({ ok: true, value: OP_CODE, label: "a 1Password login" });
    expect(asked.splice(0)).toEqual([`1password:${REF.itemId}`]);

    // Computer fill, through the team bot vault first: same code, mail untouched.
    const typed: string[] = [];
    const computer = computerFillResolverFor(vault, { principalId: LOCAL_VAULT_PRINCIPAL, botId: "bot-a", threadId: "t1" }, readOnePassword, mailbox);
    const result = await fillComputerField(computer, { credential: vaultHandle(shared.id), field: "totp" }, (value) => { typed.push(value); });
    expect(result.ok).toBe(true);
    expect(typed).toEqual([OP_CODE]);
    expect(asked.splice(0)).toEqual([`1password:${REF.itemId}`]);
  });

  it("a sender that is not an address is refused, and a real one is kept only as a flag", () => {
    const { vault } = vaultWith({ name: "Fake portal", mailFrom: "no-reply@portal.example.test" });
    expect(() => vault.update(LOCAL_VAULT_PRINCIPAL, vault.list(LOCAL_VAULT_PRINCIPAL)[0]!.id, { mailFrom: "not an address" })).toThrow(/mail sender/i);
    const plain = vault.create(LOCAL_VAULT_PRINCIPAL, { kind: "login", name: "Plain login", domains: ["portal.example.test"] });
    expect(vault.list(LOCAL_VAULT_PRINCIPAL).find((row) => row.id === plain.id)!.hasMail).toBe(false);
    vault.update(LOCAL_VAULT_PRINCIPAL, plain.id, { mailFrom: null });
    expect(vault.list(LOCAL_VAULT_PRINCIPAL).find((row) => row.id === plain.id)!.hasMail).toBe(false);
  });
});