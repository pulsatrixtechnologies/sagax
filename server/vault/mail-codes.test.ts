// The one-time code a site emails (upstream #5291): read last, after the
// login's seed and its 1Password code, and used only when it came from the
// sender bound to the login after this bot's sign-in started, within a short
// window. Any other code is refused and the sign-in waits for the person.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { botVaultPrincipal, vaultHandle } from "../../shared/credential-vault.ts";
import { fillResolverFor } from "./fill-resolver.ts";
import { CredentialVault, LOCAL_VAULT_PRINCIPAL } from "./credential-vault.ts";
import { computerFillResolverFor, fillComputerField } from "../computer/computer-credential-fill.ts";
import { redactFilledSecrets, resetFilledSecrets } from "./filled-secret-guard.ts";
import { MAIL_CODE_WINDOW_MS, pickMailCode, type MailCode, type MailCodeReader, type MailCodeRequest } from "./mail-codes.ts";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  resetFilledSecrets();
});

const T0 = Date.UTC(2026, 11, 15, 12, 0, 0);
const SENDER = "Fake Portal <no-reply@portal.example.test>";
const ADDRESS = "no-reply@portal.example.test";
const PAGE = "https://portal.example.test/verify";
const CONTEXT = { principalId: LOCAL_VAULT_PRINCIPAL, botId: "bot-a", threadId: "t1" };

/** A vault on a fake clock, with one login granted to bot-a. */
function vaultWith(item: { name: string; mailFrom?: string }) {
  const clock = { now: T0 };
  const dir = mkdtempSync(join(tmpdir(), "sagax-mail-codes-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const vault = new CredentialVault(dir, () => ({ kind: "key", key: Buffer.alloc(32, 5) }), () => clock.now);
  const saved = vault.create(LOCAL_VAULT_PRINCIPAL, { kind: "login", username: "me@example.test", password: "fake-Pa55-mail", domains: ["portal.example.test"], ...item });
  vault.grant(LOCAL_VAULT_PRINCIPAL, saved.id, { botId: "bot-a", mode: "always" });
  vault.grant(LOCAL_VAULT_PRINCIPAL, saved.id, { botId: "bot-b", mode: "always" });
  return { vault, clock, id: saved.id, handle: vaultHandle(saved.id) };
}

/** A stand-in for the person's mail: these codes, and every request it got. */
function mailbox(codes: MailCode[]): { read: MailCodeReader; reads: MailCodeRequest[] } {
  const reads: MailCodeRequest[] = [];
  return { reads, read: async (request) => { reads.push(request); return codes.map((row) => ({ ...row })); } };
}

const NO_CODE_FROM_SENDER = `"Fake portal" has no one-time code saved, and no code came by mail from its sender for this sign-in. Nothing was filled.`;

describe("a one-time code read from the login's sender", () => {
  it("takes the code its sender sent after this bot's sign-in started, and keeps the sender in the vault", async () => {
    const { vault, clock, handle } = vaultWith({ name: "Fake portal", mailFrom: SENDER });
    const mail = mailbox([
      { code: "481920", from: "No-Reply@Portal.example.test", receivedAt: T0 + 20_000 },
      { code: "111111", from: ADDRESS, receivedAt: T0 - 60_000 },
    ]);
    const access = fillResolverFor(vault, CONTEXT, undefined, undefined, { readMailCodes: mail.read });
    expect(await access.resolve({ handle, field: "password", pageUrl: PAGE })).toMatchObject({ ok: true });
    clock.now = T0 + 30_000;
    const filled = await access.resolve({ handle, field: "totp", pageUrl: PAGE });
    expect(filled).toEqual({ ok: true, value: "481920", label: "Fake portal" });
    // the reader is told only the login, the sign-in's start and the sender's address
    expect(mail.reads).toEqual([{ handle, since: T0, from: ADDRESS }]);
    // the sender never leaves the vault: no listing carries it
    expect(JSON.stringify(vault.list(LOCAL_VAULT_PRINCIPAL))).not.toContain("no-reply");
  });

  it("refuses an older code: the sign-in waits for the person", async () => {
    const { vault, clock, handle } = vaultWith({ name: "Fake portal", mailFrom: SENDER });
    const mail = mailbox([{ code: "111111", from: ADDRESS, receivedAt: T0 - 1 }]);
    const access = fillResolverFor(vault, CONTEXT, undefined, undefined, { readMailCodes: mail.read });
    await access.resolve({ handle, field: "password", pageUrl: PAGE });
    clock.now = T0 + 30_000;
    expect(await access.resolve({ handle, field: "totp", pageUrl: PAGE })).toEqual({ ok: false, code: "no_value", message: NO_CODE_FROM_SENDER });
    expect(mail.reads).toHaveLength(1);
  });

  it("refuses a code from another sender, even a look-alike", async () => {
    const { vault, clock, handle } = vaultWith({ name: "Fake portal", mailFrom: SENDER });
    const mail = mailbox([
      { code: "222222", from: "alerts@other.example.test", receivedAt: T0 + 10_000 },
      { code: "333333", from: "no-reply@portal.example.test.evil.test", receivedAt: T0 + 11_000 },
      { code: "444444", from: `"${ADDRESS}" <phish@evil.test>`, receivedAt: T0 + 12_000 },
    ]);
    const access = fillResolverFor(vault, CONTEXT, undefined, undefined, { readMailCodes: mail.read });
    await access.resolve({ handle, field: "password", pageUrl: PAGE });
    clock.now = T0 + 30_000;
    expect(await access.resolve({ handle, field: "totp", pageUrl: PAGE })).toEqual({ ok: false, code: "no_value", message: NO_CODE_FROM_SENDER });
  });

  it("reads no mail when this bot started no sign-in with the login, or started it too long ago", async () => {
    const fresh = [{ code: "555555", from: ADDRESS, receivedAt: T0 + 5_000 }];
    // no fill of the login yet
    const idle = vaultWith({ name: "Fake portal", mailFrom: SENDER });
    const idleMail = mailbox(fresh);
    idle.clock.now = T0 + 10_000;
    const idleAccess = fillResolverFor(idle.vault, CONTEXT, undefined, undefined, { readMailCodes: idleMail.read });
    expect(await idleAccess.resolve({ handle: idle.handle, field: "totp", pageUrl: PAGE })).toMatchObject({ ok: false, code: "no_value" });
    expect(idleMail.reads).toEqual([]);
    // another bot filled the password: bot-a's code is not that sign-in's
    const other = vaultWith({ name: "Fake portal", mailFrom: SENDER });
    const otherMail = mailbox(fresh);
    await fillResolverFor(other.vault, { ...CONTEXT, botId: "bot-b" }).resolve({ handle: other.handle, field: "password", pageUrl: PAGE });
    other.clock.now = T0 + 10_000;
    const otherAccess = fillResolverFor(other.vault, CONTEXT, undefined, undefined, { readMailCodes: otherMail.read });
    expect(await otherAccess.resolve({ handle: other.handle, field: "totp", pageUrl: PAGE })).toMatchObject({ ok: false, code: "no_value" });
    expect(otherMail.reads).toEqual([]);
    // the sign-in started longer ago than the window
    const stale = vaultWith({ name: "Fake portal", mailFrom: SENDER });
    const staleMail = mailbox([{ code: "666666", from: ADDRESS, receivedAt: T0 + MAIL_CODE_WINDOW_MS }]);
    const staleAccess = fillResolverFor(stale.vault, CONTEXT, undefined, undefined, { readMailCodes: staleMail.read });
    await staleAccess.resolve({ handle: stale.handle, field: "password", pageUrl: PAGE });
    stale.clock.now = T0 + MAIL_CODE_WINDOW_MS + 1;
    expect(await staleAccess.resolve({ handle: stale.handle, field: "totp", pageUrl: PAGE })).toMatchObject({ ok: false, code: "no_value" });
    expect(staleMail.reads).toEqual([]);
  });

  it("a login with no sender reads no mail, and its refusal names no mail", async () => {
    const { vault, clock, handle } = vaultWith({ name: "No sender" });
    const mail = mailbox([{ code: "777777", from: ADDRESS, receivedAt: T0 + 5_000 }]);
    const access = fillResolverFor(vault, CONTEXT, undefined, undefined, { readMailCodes: mail.read });
    await access.resolve({ handle, field: "password", pageUrl: PAGE });
    clock.now = T0 + 10_000;
    expect(await access.resolve({ handle, field: "totp", pageUrl: PAGE })).toEqual({ ok: false, code: "no_value", message: `"No sender" has no one-time code saved. Nothing was filled.` });
    expect(mail.reads).toEqual([]);
  });

  it("a code from the computer fill is typed and then redacted like a seed's code", async () => {
    const { vault, clock, handle } = vaultWith({ name: "Fake portal", mailFrom: SENDER });
    const mail = mailbox([{ code: "481920", from: ADDRESS, receivedAt: T0 + 5_000 }]);
    const computer = computerFillResolverFor(vault, CONTEXT, undefined, mail.read);
    const typed: string[] = [];
    expect((await fillComputerField(computer, { credential: handle, field: "password" }, (value) => { typed.push(value); })).ok).toBe(true);
    clock.now = T0 + 10_000;
    const result = await fillComputerField(computer, { credential: handle, field: "totp" }, (value) => { typed.push(value); });
    expect(result.ok).toBe(true);
    expect(typed).toEqual(["fake-Pa55-mail", "481920"]);
    expect(result.text).not.toContain("481920");
    expect(redactFilledSecrets("the code was 481920")).not.toContain("481920");
  });

  it("the sender the person types must be an address, or a name and an address; empty clears it", () => {
    const { vault, id } = vaultWith({ name: "Fake portal" });
    const refusal = (mailFrom: unknown) => {
      try { vault.update(LOCAL_VAULT_PRINCIPAL, id, { mailFrom }); return null; } catch (error) { return (error as { code?: string }).code; }
    };
    expect(refusal("not an address")).toBe("invalid_mail");
    expect(refusal(42)).toBe("invalid_mail");
    expect(refusal(SENDER)).toBeNull();
    expect(refusal(ADDRESS)).toBeNull();
    expect(refusal("")).toBeNull();
    expect(refusal(null)).toBeNull();
  });

  it("picks the newest fitting code, never a malformed or later one", () => {
    const since = T0;
    const now = T0 + 60_000;
    const rows: MailCode[] = [
      { code: "100001", from: ADDRESS, receivedAt: T0 + 1_000 },
      { code: "100002", from: ADDRESS, receivedAt: T0 + 2_000 },
      { code: "<b>9</b>", from: ADDRESS, receivedAt: T0 + 3_000 },
      { code: "12", from: ADDRESS, receivedAt: T0 + 4_000 },
      { code: "100005", from: ADDRESS, receivedAt: now + 1 },
    ];
    expect(pickMailCode(rows, since, ADDRESS, now)).toBe("100002");
    expect(pickMailCode([], since, ADDRESS, now)).toBeNull();
    expect(pickMailCode([{ code: "100006", from: ADDRESS, receivedAt: T0 + MAIL_CODE_WINDOW_MS + 1 }], since, ADDRESS, T0 + MAIL_CODE_WINDOW_MS + 2)).toBeNull();
  });
});

// A login that lives in 1Password keeps its own code (D-20261128-013,
// D-20261115-051): its sender's mail is read only when 1Password has none.
describe("a 1Password login's one-time code", () => {
  const REF = { via: "cli" as const, vaultId: "fake-op-vault", itemId: "fake-op-item" };
  const OP_CODE = "204816";

  function onePasswordVault() {
    const clock = { now: T0 };
    const dir = mkdtempSync(join(tmpdir(), "sagax-mail-codes-op-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const vault = new CredentialVault(dir, () => ({ kind: "key", key: Buffer.alloc(32, 5) }), () => clock.now);
    const login = { kind: "login", username: "me@example.test", domains: ["portal.example.test"], mailFrom: SENDER };
    const person = vault.create(LOCAL_VAULT_PRINCIPAL, { ...login, name: "1Password portal" }, { source: "1password", onePassword: REF });
    vault.grant(LOCAL_VAULT_PRINCIPAL, person.id, { botId: "bot-a", mode: "always" });
    const shared = vault.createForTeamBot("bot-a", { ...login, name: "Team 1Password portal" }, { source: "1password", onePassword: REF });
    vault.grant(botVaultPrincipal("bot-a"), shared.id, { botId: "bot-a", mode: "always" });
    return { vault, clock, person: vaultHandle(person.id), shared: vaultHandle(shared.id) };
  }

  it("still gets its code from 1Password, in the browser and on the computer, before any mail", async () => {
    const { vault, clock, person, shared } = onePasswordVault();
    const asked: string[] = [];
    const readOnePassword = async (_ref: unknown, field: string) => { asked.push(`1password:${field}`); return field === "totp" ? OP_CODE : "fake-op-Pa55"; };
    const mail = mailbox([{ code: "999999", from: ADDRESS, receivedAt: T0 + 5_000 }]);

    // Browser fill, the person's own vault: 1Password's code, mail untouched.
    const browser = fillResolverFor(vault, CONTEXT, readOnePassword, undefined, { readMailCodes: mail.read });
    await browser.resolve({ handle: person, field: "password", pageUrl: PAGE });
    clock.now = T0 + 10_000;
    expect(await browser.resolve({ handle: person, field: "totp", pageUrl: PAGE })).toEqual({ ok: true, value: OP_CODE, label: "a 1Password login" });

    // Computer fill, through the team bot vault first: the same code, mail untouched.
    const typed: string[] = [];
    const computer = computerFillResolverFor(vault, CONTEXT, readOnePassword, mail.read);
    await fillComputerField(computer, { credential: shared, field: "password" }, (value) => { typed.push(value); });
    const result = await fillComputerField(computer, { credential: shared, field: "totp" }, (value) => { typed.push(value); });
    expect(result.ok).toBe(true);
    expect(typed).toEqual(["fake-op-Pa55", OP_CODE]);
    expect(asked).toEqual(["1password:password", "1password:totp", "1password:password", "1password:totp"]);
    expect(mail.reads).toEqual([]);
  });

  it("reads its sender's mail only after 1Password has no code or fails", async () => {
    const { vault, clock, person, shared } = onePasswordVault();
    const mail = mailbox([
      { code: "999999", from: ADDRESS, receivedAt: T0 + 5_000 },
      { code: "888888", from: ADDRESS, receivedAt: T0 + 11_000 },
    ]);
    const noCode = async (_ref: unknown, field: string) => (field === "totp" ? null : "fake-op-Pa55");
    const browser = fillResolverFor(vault, CONTEXT, noCode, undefined, { readMailCodes: mail.read });
    await browser.resolve({ handle: person, field: "password", pageUrl: PAGE });
    clock.now = T0 + 10_000;
    expect(await browser.resolve({ handle: person, field: "totp", pageUrl: PAGE })).toMatchObject({ ok: true, value: "999999" });
    const failing = async (_ref: unknown, field: string) => { if (field === "totp") throw new Error("1Password is locked"); return "fake-op-Pa55"; };
    const computer = computerFillResolverFor(vault, CONTEXT, failing, mail.read);
    const typed: string[] = [];
    await fillComputerField(computer, { credential: shared, field: "password" }, (value) => { typed.push(value); });
    clock.now = T0 + 12_000;
    expect((await fillComputerField(computer, { credential: shared, field: "totp" }, (value) => { typed.push(value); })).ok).toBe(true);
    // the computer's sign-in started at its own password fill: the earlier code is not its code
    expect(typed).toEqual(["fake-op-Pa55", "888888"]);
    expect(mail.reads).toHaveLength(2);
  });
});
