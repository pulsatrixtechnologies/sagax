import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { VaultKeySource } from "../mcp/mcp-oauth.ts";
import { CredentialVault, LOCAL_VAULT_PRINCIPAL } from "../vault/credential-vault.ts";
import { CUSTOM_SECRET_TARGET, PRODUCT_KEY_TARGET } from "../../shared/credential-request.ts";
import type { SecretRequestCardData } from "../../shared/wire.ts";
import type { Message } from "../store.ts";
import { createSaveCustomSecret } from "./save-custom-secret.ts";

// Every value below is fake test data.
const KEY: VaultKeySource = { kind: "key", key: Buffer.alloc(32, 7) };
const NOW = 1_000_000;
const BOT = "bot-a";
const THREAD = "t1";
// The save only passes the caller's auth to answeringPrincipal, which these
// tests inject: any stand-in object will do.
const AUTH = { kind: "session", session: {}, via: "bearer", scopes: [] } as never;

function readSaved(vault: CredentialVault) {
  return async ({ principal, itemId, botId, threadId }: { principal: string; itemId: string; botId: string; threadId: string }) => {
    const read = await vault.grantedSecretValue(principal, itemId, botId, threadId);
    return read.ok ? { source: read.source, value: read.value } : null;
  };
}

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function setup(card: Partial<SecretRequestCardData> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "sagax-save-secret-"));
  dirs.push(dir);
  const vault = new CredentialVault(dir, () => KEY, () => NOW);
  const secret: SecretRequestCardData = {
    target: CUSTOM_SECRET_TARGET, label: "Deploy key", description: "", placeholder: "", helpUrl: "", requestKey: "rk-1", ...card,
  };
  const kept: Array<{ botId: string; value: string }> = [];
  const save = createSaveCustomSecret({
    secretMessage: (_botId, _threadId, messageId) => (messageId === "card-1" ? { id: "card-1", secret } as Message : null),
    phoneSubmissionInFlight: () => false,
    turnPrincipal: () => LOCAL_VAULT_PRINCIPAL,
    answeringPrincipal: () => LOCAL_VAULT_PRINCIPAL,
    savedValue: readSaved(vault),
    keepInVault: ({ principal, botId, threadId, label, value }) => {
      vault.saveFromCard(principal, { botId, threadId, label, value, grant: { mode: "always" } });
    },
    keepCardSecret: ({ botId, value }) => { secret.savedAt = NOW; kept.push({ botId, value }); },
    resumeSecretCard: () => true,
    currentSecretState: () => ({ provided: true, resumed: true }),
    warn: () => {},
  });
  return { dir, vault, secret, kept, save };
}

const TYPED = "fake-typed-card-secret";
const SAVED = "fake-saved-item-secret";

describe("saveCustomSecret (a card answer kept for the bot that asked)", () => {
  it("keeps the typed value in the person's vault, granted to the bot for good", async () => {
    const { dir, vault, kept, save } = setup();
    const result = await save(AUTH, BOT, THREAD, "card-1", { value: `  ${TYPED}  ` });
    expect(result.status).toBe(200);
    const listing = vault.list(LOCAL_VAULT_PRINCIPAL);
    expect(listing).toHaveLength(1);
    expect(listing[0]).toMatchObject({ kind: "apiKey", name: "Deploy key", hasApiKey: true, fromCard: { label: "Deploy key", savedAt: NOW } });
    expect(listing[0]!.grants).toEqual([{ botId: BOT, mode: "always", grantedAt: NOW }]);
    expect(vault.granted(LOCAL_VAULT_PRINCIPAL, listing[0]!.id, BOT, "t9")).toBe(true);
    expect(JSON.stringify(listing)).not.toContain(TYPED);
    expect(readFileSync(join(dir, "credential-vault.enc"), "utf8")).not.toContain(TYPED);
    expect(kept).toEqual([{ botId: BOT, value: TYPED }]);
  });

  it("copies a saved item this bot may use, never showing the value, and records last used", async () => {
    const { vault, kept, save } = setup();
    const saved = vault.saveFromCard(LOCAL_VAULT_PRINCIPAL, { botId: BOT, threadId: THREAD, label: "Deploy key", value: SAVED, grant: { mode: "always" } });
    expect(vault.item(LOCAL_VAULT_PRINCIPAL, saved.id)?.lastUsedAt).toBeUndefined();
    const result = await save(AUTH, BOT, THREAD, "card-1", { itemId: saved.id });
    expect(result.status).toBe(200);
    expect(vault.list(LOCAL_VAULT_PRINCIPAL)).toHaveLength(1);
    expect(kept).toEqual([{ botId: BOT, value: SAVED }]);
    expect(vault.item(LOCAL_VAULT_PRINCIPAL, saved.id)).toMatchObject({ lastUsedAt: NOW, lastUsedBy: BOT });
  });

  it("refuses an item this bot has no grant on and writes nothing", async () => {
    const { vault, kept, save } = setup();
    const other = vault.saveFromCard(LOCAL_VAULT_PRINCIPAL, { botId: "bot-b", threadId: THREAD, label: "Deploy key", value: SAVED, grant: { mode: "always" } });
    const result = await save(AUTH, BOT, THREAD, "card-1", { itemId: other.id });
    expect(result.status).toBe(404);
    await expect(vault.grantedSecretValue(LOCAL_VAULT_PRINCIPAL, other.id, BOT, THREAD)).resolves.toEqual({ ok: false, reason: "not_granted" });
    expect(vault.item(LOCAL_VAULT_PRINCIPAL, other.id)?.lastUsedAt).toBeUndefined();
    expect(vault.list(LOCAL_VAULT_PRINCIPAL)).toHaveLength(1);
    expect(kept).toEqual([]);
  });

  it("refuses a once grant held in another conversation and writes nothing", async () => {
    const { vault, kept, save } = setup();
    const once = vault.saveFromCard(LOCAL_VAULT_PRINCIPAL, { botId: BOT, threadId: "t9", label: "Deploy key", value: SAVED, grant: { mode: "once" } });
    expect((await save(AUTH, BOT, THREAD, "card-1", { itemId: once.id })).status).toBe(404);
    expect(vault.item(LOCAL_VAULT_PRINCIPAL, once.id)?.lastUsedAt).toBeUndefined();
    expect(kept).toEqual([]);
  });

  // #8620: a linked password-manager item is a card secret by name, as a ref
  // only; a card whose delivery is a file refuses it (the value would stay in
  // the bot's workspace as a plain file).
  function opSavedValue() {
    return async () => ({ source: "1password" as const, value: "fake-op-card-key" });
  }

  it("keeps a picked password-manager item on a ref card, by its source and value", async () => {
    const { vault, kept } = setup();
    const withOp = createSaveCustomSecret({
      secretMessage: (_botId, _threadId, messageId) => (messageId === "card-1" ? { id: "card-1", secret: { target: CUSTOM_SECRET_TARGET, label: "Deploy key", description: "", placeholder: "", helpUrl: "", requestKey: "rk-1", delivery: "ref" } } as Message : null),
      phoneSubmissionInFlight: () => false,
      turnPrincipal: () => LOCAL_VAULT_PRINCIPAL,
      answeringPrincipal: () => LOCAL_VAULT_PRINCIPAL,
      savedValue: opSavedValue(),
      keepInVault: ({ principal, botId, threadId, label, value }) => { vault.saveFromCard(principal, { botId, threadId, label, value, grant: { mode: "always" } }); },
      keepCardSecret: ({ botId, value }) => { kept.push({ botId, value }); },
      resumeSecretCard: () => true,
      currentSecretState: () => ({ provided: true, resumed: true }),
      warn: () => {},
    });
    const result = await withOp(AUTH, BOT, THREAD, "card-1", { itemId: "op-item-id" });
    expect(result.status).toBe(200);
    expect(kept).toEqual([{ botId: BOT, value: "fake-op-card-key" }]);
  });

  it("refuses a picked password-manager item on a file card and writes nothing", async () => {
    const { vault, kept } = setup();
    const withOp = createSaveCustomSecret({
      secretMessage: (_botId, _threadId, messageId) => (messageId === "card-1" ? { id: "card-1", secret: { target: CUSTOM_SECRET_TARGET, label: "Deploy key", description: "", placeholder: "", helpUrl: "", requestKey: "rk-1", delivery: "file" } } as Message : null),
      phoneSubmissionInFlight: () => false,
      turnPrincipal: () => LOCAL_VAULT_PRINCIPAL,
      answeringPrincipal: () => LOCAL_VAULT_PRINCIPAL,
      savedValue: opSavedValue(),
      keepInVault: ({ principal, botId, threadId, label, value }) => { vault.saveFromCard(principal, { botId, threadId, label, value, grant: { mode: "always" } }); },
      keepCardSecret: ({ botId, value }) => { kept.push({ botId, value }); },
      resumeSecretCard: () => true,
      currentSecretState: () => ({ provided: true, resumed: true }),
      warn: () => {},
    });
    const result = await withOp(AUTH, BOT, THREAD, "card-1", { itemId: "op-item-id" });
    expect(result.status).toBe(400);
    expect(String(result.body.error)).toMatch(/reference/i);
    expect(kept).toEqual([]);
    expect(vault.list(LOCAL_VAULT_PRINCIPAL)).toHaveLength(0);
    // A typed value on the same file card still works.
    expect((await withOp(AUTH, BOT, THREAD, "card-1", { value: TYPED })).status).toBe(200);
    expect(kept).toEqual([{ botId: BOT, value: TYPED }]);
  });

  it("refuses a typed value and a picked item together, writing nothing", async () => {
    const { vault, kept, save } = setup();
    const saved = vault.saveFromCard(LOCAL_VAULT_PRINCIPAL, { botId: BOT, threadId: THREAD, label: "Deploy key", value: SAVED, grant: { mode: "always" } });
    expect((await save(AUTH, BOT, THREAD, "card-1", { value: TYPED, itemId: saved.id })).status).toBe(400);
    expect(vault.list(LOCAL_VAULT_PRINCIPAL)).toHaveLength(1);
    expect(vault.item(LOCAL_VAULT_PRINCIPAL, saved.id)?.lastUsedAt).toBeUndefined();
    expect(kept).toEqual([]);
  });

  it("still asks for one of them and keeps the card's own refusals", async () => {
    const { save } = setup();
    expect((await save(AUTH, BOT, THREAD, "card-1", {})).status).toBe(400);
    expect((await save(AUTH, BOT, THREAD, "card-1", { value: "x" })).status).toBe(200);
    expect((await save(AUTH, BOT, THREAD, "card-1", { value: "y" })).status).toBe(409);
    expect((await setup({ dismissed: true }).save(AUTH, BOT, THREAD, "card-1", { value: "x" })).status).toBe(409);
    expect((await setup({ target: PRODUCT_KEY_TARGET }).save(AUTH, BOT, THREAD, "card-1", { value: "x" })).status).toBe(400);
    expect((await setup().save(AUTH, BOT, THREAD, "missing", { value: "x" })).status).toBe(404);
  });

  it("says the secret was kept when the card's delivery fails after the vault write", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-save-secret-"));
    dirs.push(dir);
    const vault = new CredentialVault(dir, () => KEY, () => NOW);
    const secret: SecretRequestCardData = {
      target: CUSTOM_SECRET_TARGET, label: "Deploy key", description: "", placeholder: "", helpUrl: "", requestKey: "rk-1",
    };
    const save = createSaveCustomSecret({
      secretMessage: (_botId, _threadId, messageId) => (messageId === "card-1" ? { id: "card-1", secret } as Message : null),
      phoneSubmissionInFlight: () => false,
      turnPrincipal: () => LOCAL_VAULT_PRINCIPAL,
      answeringPrincipal: () => LOCAL_VAULT_PRINCIPAL,
      savedValue: readSaved(vault),
      keepInVault: ({ principal, botId, threadId, label, value }) => {
        vault.saveFromCard(principal, { botId, threadId, label, value, grant: { mode: "always" } });
      },
      keepCardSecret: () => { throw new Error("store down"); },
      resumeSecretCard: () => true,
      currentSecretState: () => ({ provided: true, resumed: true }),
      warn: () => {},
    });
    const result = await save(AUTH, BOT, THREAD, "card-1", { value: TYPED });
    expect(result.status).toBe(500);
    expect(String(result.body.error)).toContain("kept in the vault");
    expect(vault.list(LOCAL_VAULT_PRINCIPAL)).toHaveLength(1);
  });
});

// Section 6 point 6 of the plan: two people with items of the same name. The
// wiring (which vault a card save writes into, which vault a picked item is
// read from) lives here, not in the deps below.
const PERSON_A = "person-a";
const PERSON_B = "person-b";

describe("the card's save writes only to the answering person's own vault", () => {
  function twoPeople(turn: string | null, answering: string | null) {
    const dir = mkdtempSync(join(tmpdir(), "sagax-save-secret-"));
    dirs.push(dir);
    const vault = new CredentialVault(dir, () => KEY, () => NOW);
    const secret: SecretRequestCardData = {
      target: CUSTOM_SECRET_TARGET, label: "Deploy key", description: "", placeholder: "", helpUrl: "", requestKey: "rk-1",
    };
    const writes: string[] = [];
    const kept: string[] = [];
    const save = createSaveCustomSecret({
      secretMessage: (_botId, _threadId, messageId) => (messageId === "card-1" ? { id: "card-1", secret } as Message : null),
      phoneSubmissionInFlight: () => false,
      turnPrincipal: () => turn,
      answeringPrincipal: () => answering,
      savedValue: readSaved(vault),
      keepInVault: ({ principal, botId, threadId, label, value }) => {
        writes.push(principal);
        vault.saveFromCard(principal, { botId, threadId, label, value, grant: { mode: "always" } });
      },
      keepCardSecret: ({ value }) => { secret.savedAt = NOW; kept.push(value); },
      resumeSecretCard: () => true,
      currentSecretState: () => ({ provided: true, resumed: true }),
      warn: () => {},
    });
    return { vault, writes, kept, save };
  }

  it("keeps B's answer to A's card in the card's delivery only, writing into nobody's vault", async () => {
    const { vault, writes, kept, save } = twoPeople(PERSON_A, PERSON_B);
    const result = await save(AUTH, BOT, THREAD, "card-1", { value: TYPED });
    expect(result.status).toBe(200);
    expect(writes).toEqual([]);
    expect(vault.list(PERSON_A)).toEqual([]);
    expect(vault.list(PERSON_B)).toEqual([]);
    expect(kept).toEqual([TYPED]);
  });

  it("refuses B picking A's saved item by id, writing nothing", async () => {
    const { vault, writes, kept, save } = twoPeople(PERSON_A, PERSON_B);
    const itemA = vault.saveFromCard(PERSON_A, { botId: BOT, threadId: THREAD, label: "Deploy key", value: SAVED, grant: { mode: "always" } });
    const result = await save(AUTH, BOT, THREAD, "card-1", { itemId: itemA.id });
    expect(result.status).toBe(404);
    expect(writes).toEqual([]);
    expect(kept).toEqual([]);
    expect(vault.list(PERSON_A)).toHaveLength(1);
  });

  it("writes nothing anywhere on an organization server with no known turn person, not even the local vault", async () => {
    const { vault, writes, save } = twoPeople(null, PERSON_B);
    const result = await save(AUTH, BOT, THREAD, "card-1", { value: TYPED });
    expect(result.status).toBe(200);
    expect(writes).toEqual([]);
    expect(vault.list(LOCAL_VAULT_PRINCIPAL)).toEqual([]);
    expect(vault.list(PERSON_B)).toEqual([]);
  });
});