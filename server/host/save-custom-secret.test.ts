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
    savedValue: ({ itemId, botId, threadId }) => vault.cardValue(LOCAL_VAULT_PRINCIPAL, itemId, botId, threadId),
    keepInVault: ({ botId, threadId, label, value }) => {
      vault.saveFromCard(LOCAL_VAULT_PRINCIPAL, { botId, threadId, label, value, grant: { mode: "always" } });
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
  it("keeps the typed value in the person's vault, granted to the bot for good", () => {
    const { dir, vault, kept, save } = setup();
    const result = save(BOT, THREAD, "card-1", { value: `  ${TYPED}  ` });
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

  it("copies a saved item this bot may use, never showing the value", () => {
    const { vault, kept, save } = setup();
    const saved = vault.saveFromCard(LOCAL_VAULT_PRINCIPAL, { botId: BOT, threadId: THREAD, label: "Deploy key", value: SAVED, grant: { mode: "always" } });
    const result = save(BOT, THREAD, "card-1", { itemId: saved.id });
    expect(result.status).toBe(200);
    expect(vault.list(LOCAL_VAULT_PRINCIPAL)).toHaveLength(1);
    expect(kept).toEqual([{ botId: BOT, value: SAVED }]);
  });

  it("refuses an item this bot has no grant on and writes nothing", () => {
    const { vault, kept, save } = setup();
    const other = vault.saveFromCard(LOCAL_VAULT_PRINCIPAL, { botId: "bot-b", threadId: THREAD, label: "Deploy key", value: SAVED, grant: { mode: "always" } });
    const result = save(BOT, THREAD, "card-1", { itemId: other.id });
    expect(result.status).toBe(404);
    expect(vault.cardValue(LOCAL_VAULT_PRINCIPAL, other.id, BOT, THREAD)).toBeNull();
    expect(vault.list(LOCAL_VAULT_PRINCIPAL)).toHaveLength(1);
    expect(kept).toEqual([]);
  });

  it("refuses a once grant held in another conversation and writes nothing", () => {
    const { vault, kept, save } = setup();
    const once = vault.saveFromCard(LOCAL_VAULT_PRINCIPAL, { botId: BOT, threadId: "t9", label: "Deploy key", value: SAVED, grant: { mode: "once" } });
    expect(save(BOT, THREAD, "card-1", { itemId: once.id }).status).toBe(404);
    expect(kept).toEqual([]);
  });

  it("refuses a typed value and a picked item together, writing nothing", () => {
    const { vault, kept, save } = setup();
    const saved = vault.saveFromCard(LOCAL_VAULT_PRINCIPAL, { botId: BOT, threadId: THREAD, label: "Deploy key", value: SAVED, grant: { mode: "always" } });
    expect(save(BOT, THREAD, "card-1", { value: TYPED, itemId: saved.id }).status).toBe(400);
    expect(vault.list(LOCAL_VAULT_PRINCIPAL)).toHaveLength(1);
    expect(kept).toEqual([]);
  });

  it("still asks for one of them and keeps the card's own refusals", () => {
    const { save } = setup();
    expect(save(BOT, THREAD, "card-1", {}).status).toBe(400);
    expect(save(BOT, THREAD, "card-1", { value: "x" }).status).toBe(200);
    expect(save(BOT, THREAD, "card-1", { value: "y" }).status).toBe(409);
    expect(setup({ dismissed: true }).save(BOT, THREAD, "card-1", { value: "x" }).status).toBe(409);
    expect(setup({ target: PRODUCT_KEY_TARGET }).save(BOT, THREAD, "card-1", { value: "x" }).status).toBe(400);
    expect(setup().save(BOT, THREAD, "missing", { value: "x" }).status).toBe(404);
  });
});