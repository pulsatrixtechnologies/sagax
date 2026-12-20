// The credential vault: logins (user name, password, one-time code seed),
// API keys, notes, cards, addresses and contacts. One sealed file per owner:
//
//   solo or desktop       DATA_DIR/credential-vault.enc
//   organization person   DATA_DIR/principals/<pid>/credential-vault.enc
//   team bot (shared)     DATA_DIR/bots/<botId>/credential-vault.enc
//
// AES-256-GCM with a key derived (HKDF) from the server's vault key, the one
// mcp-oauth.enc uses (server/mcp/mcp-oauth.ts resolveVaultKey): on the desktop
// that key lives in the OS keychain through Electron safeStorage
// (credentials.bin) and reaches the server as SAGAX_MCP_OAUTH_KEY; a
// headless server keeps it in a 0600 key file beside its data. The
// additional data names the owner (person or bot:<id>), so a file copied
// into another folder does not open. Never a plaintext store: values leave
// only through resolveForFill / resolveForComputerFill (browser and computer
// fill paths), after grant checks. Listings carry booleans.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import {
  bindingUrl,
  botIdFromVaultPrincipal,
  botVaultPrincipal,
  MAX_VAULT_DOMAINS,
  MAX_VAULT_ITEMS,
  VAULT_GRANT_MODES,
  VAULT_ITEM_KINDS,
  VAULT_ONCE_GRANT_MS,
  VAULT_SINGLE_USE_MS,
  VAULT_TURN_LEND_MS,
  itemIdFromHandle,
  purchaseIdFromWalletHandle,
  walletCardHandle,
  vaultHandle,
  normalizeVaultDomain,
  parseCommandVariable,
  parseVaultInjection,
  VAULT_INJECTION_MODES,
  vaultDomainMatches,
  domainOfPage,
  underBasePath,
  type VaultApiInjection,
  type VaultFillField,
  type VaultGrantMode,
  type VaultItemKind,
  type VaultItemListing,
} from "../../shared/credential-vault.ts";

import {
  cardExpiryText,
  isPaymentFillField,
  mergeCard,
  parseAddress,
  parseAmount,
  parseContact,
  parseCurrency,
  publicCard,
  inAppDigitalPurchaseRefusal,
  purchaseBotNote,
  purchaseCardText,
  type PurchaseCategory,
  type PurchaseFlightLeg,
  type PurchaseItem,
  type PaymentFillField,
  type StoredAddress,
  type StoredCard,
  type StoredContact,
} from "../../shared/payment-vault.ts";
import { isSingleUseWallet, redactCardNumbers, requestSingleUseToken, walletLinkView, walletName, type SingleUseWallet, type WalletLinkView } from "../../shared/single-use-card.ts";
import { mergePatch, planVaultImport, type VaultDuplicateMode, type VaultExportFormat, type VaultTransferItem } from "../../shared/credential-vault-transfer.ts";
import { ORDER_STEPS, type OrderTracking, type TrackingInput } from "../../shared/order-tracking.ts";
import {
  allowanceRefusal,
  mergePaymentsSettings,
  methodEquals,
  methodKey,
  sumAmounts,
  utcMonthKey,
  type PaymentMethodListing,
  type PaymentMethodRef,
  type PaymentsSettings,
  standingPurchaseMerchant,
} from "../../shared/payments-settings.ts";
import { cartKey, paymentFormKey } from "./payment-approval-keys.ts";
import { localSecretProvider, secretProviderFor, type VaultSecretSource } from "./providers.ts";
import { mailCodeFor, mailCodeMissing, parseMailSender, type MailCodeReader } from "./mail-codes.ts";
import { writeFileAtomic } from "../atomic.ts";
import { tightenOwnerOnlyFile } from "../owner-only-acl.ts";
import type { VaultKeySource } from "../mcp/mcp-oauth.ts";
import { principalDir } from "../people/person-connections.ts";
import { parseTotpSeed, totp } from "../auth/totp.ts";
import type { IssuedCard, WalletIssuer } from "../wallet-issuer.ts";

export const LOCAL_VAULT_PRINCIPAL = "local";
/** #8623: where an organization server keeps the keys of the MCP servers it
 * shares. No person's id can spell it (server/people/person-connections.ts
 * PRINCIPAL_ID has no "@"), so no session or route ever names this store. */
export const INSTALLATION_VAULT_PRINCIPAL = "@installation";
const FILE = "credential-vault.enc";
/** #8623: which items a save of an MCP server created, kept beside the vault
 * file and never inside it: the vault document is parsed whole against a
 * strict schema, so a field an earlier version does not know would make that
 * version refuse the entire vault. An earlier version ignores this file. */
const MCP_KEY_INDEX_FILE = "mcp-key-index.enc";
const MCP_KEY_INDEX_AAD_PREFIX = "sagax mcp-key-index v1";
/** Whose configuration holds the pointer: the installation's shared list, or a person's own servers. */
export type McpKeyScope = "shared" | "personal";
const AAD_PREFIX = "sagax credential-vault v1";
const HKDF_INFO = Buffer.from("sagax credential-vault key v1");
const BOT_ID = /^[\w-]{1,128}$/;
const THREAD_ID = /^[\w:.-]{1,200}$/;

const grantSchema = z.object({
  botId: z.string().regex(BOT_ID),
  mode: z.enum(VAULT_GRANT_MODES),
  threadId: z.string().regex(THREAD_ID).optional(),
  grantedAt: z.number(),
  expiresAt: z.number().optional(),
  /** 2026-10-21 (review of #954): a 1Password item allowed once is one
   * sign-in, not 15 minutes: its first fill starts a short window
   * (VAULT_SINGLE_USE_MS) for that sign-in's steps, then it is gone. */
  singleUse: z.boolean().optional(),
  usedAt: z.number().optional(),
}).strict();

const onePasswordRefSchema = z.object({
  via: z.enum(["cli", "connect"]),
  vaultId: z.string().min(1).max(128),
  itemId: z.string().min(1).max(128),
}).strict();

const cardSchema = z.object({
  pan: z.string().regex(/^\d{13,19}$/),
  cvv: z.string().regex(/^\d{3,4}$/),
  expMonth: z.number().int().min(1).max(12),
  expYear: z.number().int().min(2000).max(2100),
  holder: z.string().min(1).max(80),
  brand: z.enum(["visa", "mastercard", "amex", "discover", "card"]),
  last4: z.string().regex(/^\d{4}$/),
}).strict();

const addressSchema = z.object({
  recipient: z.string().min(1).max(80),
  line1: z.string().min(1).max(120),
  line2: z.string().min(1).max(120).optional(),
  city: z.string().min(1).max(80),
  region: z.string().min(1).max(80).optional(),
  postal: z.string().min(1).max(20),
  country: z.string().regex(/^[A-Z]{2}$/),
  phone: z.string().min(1).max(32).optional(),
}).strict();

const contactSchema = z.object({
  fullName: z.string().min(1).max(80),
  email: z.string().min(3).max(120).optional(),
  phone: z.string().min(1).max(32).optional(),
  company: z.string().min(1).max(80).optional(),
}).strict();

const purchaseSchema = z.object({
  id: z.string().regex(/^pay_[a-f0-9]{16}$/),
  botId: z.string().regex(BOT_ID),
  threadId: z.string().regex(THREAD_ID),
  merchant: z.string().min(1).max(80),
  domain: z.string().min(1).max(253),
  amount: z.string().regex(/^\d{1,6}\.\d{2}$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
  cardId: z.string().regex(/^[a-z0-9]{8,40}$/).optional(),
  wallet: z.enum(["shop_pay", "link"]).optional(),
  addressId: z.string().regex(/^[a-z0-9]{8,40}$/).optional(),
  contactId: z.string().regex(/^[a-z0-9]{8,40}$/).optional(),
  // "always" is only read from files written before the rule of
  // 2026-10-22 (every purchase its own card): it never covers a payment
  status: z.enum(["pending", "once", "always", "denied"]),
  createdAt: z.number(),
  answeredAt: z.number().optional(),
  expiresAt: z.number().optional(),
  via: z.string().min(1).max(80).optional(),
  // R13 (purchase agent): what the cart holds, and the receipt once the
  // shop confirmed it (record_purchase)
  items: z.array(z.object({ name: z.string().min(1).max(120), quantity: z.number().int().min(1).max(999), price: z.string().regex(/^\d{1,6}\.\d{2}$/).optional() }).strict()).max(30).optional(),
  flights: z.array(z.object({ from: z.string().min(1).max(80), to: z.string().min(1).max(80), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), flight: z.string().min(1).max(20).optional(), passenger: z.string().min(1).max(80).optional() }).strict()).max(8).optional(),
  // the approved cart above never changes; the shop's receipt sits beside
  // it, as the bot declared it (record_purchase): Sagax does not read it
  // from the page, and the card says so
  receipt: z.object({
    at: z.number(),
    orderRef: z.string().min(1).max(64).optional(),
    total: z.string().regex(/^\d{1,6}\.\d{2}$/).optional(),
    items: z.array(z.object({ name: z.string().min(1).max(120), quantity: z.number().int().min(1).max(999), price: z.string().regex(/^\d{1,6}\.\d{2}$/).optional() }).strict()).max(30).optional(),
    flights: z.array(z.object({ from: z.string().min(1).max(80), to: z.string().min(1).max(80), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), flight: z.string().min(1).max(20).optional(), passenger: z.string().min(1).max(80).optional() }).strict()).max(8).optional(),
  }).strict().optional(),
  // a once approval is used at the first payment field filled, of any
  // kind: the other fields of that same form and page may follow for a few
  // minutes, each once (re-review of #956)
  cardFilledAt: z.number().optional(),
  // 2026-10-29: where the parcel is, as the bot declared it
  // (record_purchase, update_order_tracking; shared/order-tracking.ts)
  tracking: z.object({
    step: z.enum(ORDER_STEPS),
    carrier: z.string().min(1).max(60).optional(),
    number: z.string().min(1).max(64).optional(),
    url: z.string().min(1).max(1_000).optional(),
    eta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    note: z.string().min(1).max(160).optional(),
    updatedAt: z.number(),
  }).strict().optional(),
  formKey: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  filledFields: z.array(z.string().min(1).max(40)).max(20).optional(),
}).strict().superRefine((row, ctx) => {
  if (!row.cardId && !row.wallet) ctx.addIssue({ code: "custom", message: "a purchase needs a card or a wallet" });
});

const injectionSchema = z.object({
  mode: z.enum(VAULT_INJECTION_MODES),
  header: z.string().min(1).max(64).optional(),
  param: z.string().min(1).max(64).optional(),
  basePath: z.string().min(1).max(200).optional(),
}).strict();

const itemSchema = z.object({
  id: z.string().regex(/^[a-z0-9]{8,40}$/),
  kind: z.enum(VAULT_ITEM_KINDS),
  name: z.string().min(1).max(120),
  username: z.string().max(512).optional(),
  domains: z.array(z.string()).max(MAX_VAULT_DOMAINS),
  password: z.string().max(4_096).optional(),
  totpSeed: z.string().max(1_024).optional(),
  /** login: the sender its emailed one-time codes come from (server/vault/mail-codes.ts); never to a bot. */
  mailFrom: z.string().max(512).optional(),
  apiKey: z.string().max(16_384).optional(),
  notes: z.string().max(16_384).optional(),
  card: cardSchema.optional(),
  address: addressSchema.optional(),
  contact: contactSchema.optional(),
  source: z.enum(["local", "1password"]),
  onePassword: onePasswordRefSchema.optional(),
  /** 2026-10-26: an API key Sagax sends itself to the item's sites
   * (server/vault/credential-http.ts), and the command variable the person chose. */
  injection: injectionSchema.optional(),
  commandVariable: z.string().regex(/^[A-Z_][A-Z0-9_]{0,63}$/).optional(),
  grants: z.array(grantSchema).max(200),
  createdAt: z.number(),
  updatedAt: z.number(),
  lastUsedAt: z.number().optional(),
  lastUsedBy: z.string().regex(BOT_ID).optional(),
  /** 2026-12-15 (D-20261215-014): the secret was typed on a card of this bot; the card's label and when it was saved. Metadata only, never the value. */
  fromCard: z.object({ label: z.string().min(1).max(120), savedAt: z.number() }).strict().optional(),
}).strict();

const paymentMethodSchema = z.union([
  z.object({ type: z.literal("card"), cardId: z.string().regex(/^[a-z0-9]{8,40}$/) }).strict(),
  z.object({ type: z.literal("wallet"), wallet: z.enum(["shop_pay", "link"]) }).strict(),
]);

const botAllowanceSchema = z.object({
  enabled: z.boolean().optional(),
  perPurchaseLimit: z.string().regex(/^\d{1,6}\.\d{2}$/).optional(),
  perMonthLimit: z.string().regex(/^\d{1,6}\.\d{2}$/).optional(),
  merchants: z.array(z.string().min(1).max(253)).max(50).optional(),
  alwaysMerchants: z.array(z.string().min(1).max(253)).max(50).optional(),
}).strict();

const paymentsSchema = z.object({
  defaultMethod: paymentMethodSchema.optional(),
  bots: z.record(z.string(), botAllowanceSchema).optional(),
}).strict();

const documentSchema = z.object({
  version: z.literal(1),
  items: z.record(z.string(), itemSchema),
  purchases: z.record(z.string(), purchaseSchema).optional(),
  wallets: z.object({
    shop_pay: z.object({ chosen: z.literal(true) }).strict().optional(),
    link: z.object({ chosen: z.literal(true) }).strict().optional(),
  }).strict().optional(),
  /** Default method and per-bot allowances (shared/payments-settings.ts). */
  payments: paymentsSchema.optional(),
}).strict();

export type StoredVaultItem = z.infer<typeof itemSchema>;
export type StoredPurchase = z.infer<typeof purchaseSchema>;
export type OnePasswordRef = z.infer<typeof onePasswordRefSchema>;
type VaultDocument = z.infer<typeof documentSchema>;

export interface PurchaseListing {
  id: string;
  botId: string;
  threadId: string;
  merchant: string;
  domain: string;
  amount: string;
  currency: string;
  cardName: string;
  cardLast4: string;
  cardBrand: string;
  /** Shop Pay or Link, when this purchase asks for a one-time card. */
  wallet?: SingleUseWallet;
  addressName?: string;
  contactName?: string;
  status: StoredPurchase["status"];
  via?: string;
  createdAt: number;
  title: string;
  line: string;
  items?: PurchaseItem[];
  flights?: PurchaseFlightLeg[];
  orderRef?: string;
  doneAt?: number;
  /** What the shop confirmed, beside the approved cart. */
  receipt?: { orderRef?: string; total?: string; items?: PurchaseItem[]; flights?: PurchaseFlightLeg[] };
  /** The confirmed total is not the approved amount. */
  mismatch?: boolean;
  /** Where the parcel is (shared/order-tracking.ts), once ordered. */
  tracking?: OrderTracking;
}

export class CredentialVaultError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(message: string, code: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** What a person types to create or change an item. A secret field left
 * out keeps its value; an empty string clears it. */
export interface VaultItemInput {
  kind?: unknown;
  name?: unknown;
  username?: unknown;
  domains?: unknown;
  password?: unknown;
  totpSeed?: unknown;
  /** login: the sender its emailed one-time codes come from; null or "" turns it off. */
  mailFrom?: unknown;
  apiKey?: unknown;
  notes?: unknown;
  /** apiKey: how Sagax sends it (VaultApiInjection); null turns it off. */
  injection?: unknown;
  /** apiKey: the command variable's name; null or "" turns it off. */
  commandVariable?: unknown;
  /** A card, an address or a contact. A blank secret on an edit keeps it. */
  card?: unknown;
  address?: unknown;
  contact?: unknown;
}

const REVEAL_FIELDS = ["password", "apiKey", "notes", "pan", "cvv"] as const;
export type VaultRevealField = (typeof REVEAL_FIELDS)[number];

/** Reads a 1Password item's field at fill time (server/onepassword.ts). */
export type OnePasswordFieldReader = (ref: OnePasswordRef, field: VaultFillField) => Promise<string | null>;

export interface VaultImportOutcome {
  created: number;
  merged: number;
  /** Matched a saved item and left as it was. */
  duplicates: number;
  /** Repeated an earlier item of the file. */
  inFile: number;
  /** Over the vault's item limit. */
  overLimit: number;
  /** Refused by the vault's rules (a seed it cannot read, a site it refuses). */
  refused: number;
}

export type RequestResolution =
  | { ok: true; value: string; injection: VaultApiInjection; username?: string; domains: string[]; label: string }
  | { ok: false; code: "unknown_item" | "not_injectable" | "not_granted" | "wrong_origin" | "no_value" | "unavailable"; message: string };

export type FillResolution =
  | { ok: true; value: string; item: VaultItemListing; field: VaultFillField }
  | { ok: false; code: "unknown_item" | "not_granted" | "wrong_origin" | "no_value" | "unavailable"; message: string };

function deriveKey(source: Buffer): Buffer {
  return Buffer.from(hkdfSync("sha256", source, Buffer.alloc(0), HKDF_INFO, 32));
}

const mcpKeyIndexSchema = z.object({
  version: z.literal(1),
  keys: z.record(z.string().regex(/^[0-9a-f]{24}$/u), z.enum(["shared", "personal"])),
}).strict();
type McpKeyIndex = z.infer<typeof mcpKeyIndexSchema>;

function aad(principalId: string): Buffer {
  return Buffer.from(`${AAD_PREFIX}\0${principalId}`);
}

function newItemId(): string {
  return randomBytes(12).toString("hex");
}

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw new CredentialVaultError(`${field} must be text`, "invalid_field");
  if (value.length > max) throw new CredentialVaultError(`${field} is too long`, "invalid_field");
  return value;
}

function domainsFrom(value: unknown): string[] {
  if (value === undefined) return [];
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\s,]+/) : null;
  if (!list) throw new CredentialVaultError("domains must be a list of site names", "invalid_domains");
  const out: string[] = [];
  for (const raw of list) {
    if (typeof raw === "string" && !raw.trim()) continue;
    const domain = normalizeVaultDomain(raw);
    if (!domain) throw new CredentialVaultError("A site must be a name such as example.com", "invalid_domains");
    if (!out.includes(domain)) out.push(domain);
  }
  if (out.length > MAX_VAULT_DOMAINS) throw new CredentialVaultError(`At most ${MAX_VAULT_DOMAINS} sites per item`, "invalid_domains");
  return out;
}

function activeGrants(item: StoredVaultItem, now: number): StoredVaultItem["grants"] {
  // #3294: a 1Password item keeps an Always like any other item
  return item.grants.filter((grant) => grant.mode === "always" || (grant.expiresAt ?? 0) > now);
}

/** The grants left once a new grant for this bot is added, per grant(): an
 * always grant replaces every grant of the bot, a once grant replaces only
 * the grants of the same conversation and keeps the bot's always grant. */
function keptAfterGrant(grants: StoredVaultItem["grants"], grant: { botId: string; mode: VaultGrantMode; threadId?: string }): StoredVaultItem["grants"] {
  return grants.filter((row) => !(row.botId === grant.botId && (grant.mode === "always" || row.threadId === grant.threadId)));
}

/** How the bot is told about an item: a 1Password item's own title never
 * reaches it (review of #954), in a refusal or a result. */
function botName(item: StoredVaultItem): string {
  return item.source === "1password" ? "this 1Password login" : `"${item.name}"`;
}

export function listingOf(item: StoredVaultItem, now: number = Date.now()): VaultItemListing {
  return {
    id: item.id,
    kind: item.kind,
    name: item.name,
    ...(item.username ? { username: item.username } : {}),
    domains: [...item.domains],
    hasPassword: Boolean(item.password) || (item.source === "1password" && item.kind === "login"),
    hasTotp: Boolean(item.totpSeed),
    hasApiKey: Boolean(item.apiKey),
    hasNotes: Boolean(item.notes),
    ...(item.card ? { card: publicCard(item.card) } : {}),
    ...(item.address ? { address: { ...item.address } } : {}),
    ...(item.contact ? { contact: { ...item.contact } } : {}),
    source: item.source,
    ...(item.injection ? { injection: { ...item.injection } } : {}),
    ...(item.commandVariable ? { commandVariable: item.commandVariable } : {}),
    grants: activeGrants(item, now).map((grant) => ({ ...grant })),
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    ...(item.lastUsedAt ? { lastUsedAt: item.lastUsedAt } : {}),
    ...(item.lastUsedBy ? { lastUsedBy: item.lastUsedBy } : {}),
    ...(item.fromCard ? { fromCard: { ...item.fromCard } } : {}),
  };
}

/** 2026-10-29: a login lent for one turn, held in memory only. */
interface LentLogin {
  principalId: string;
  item: StoredVaultItem;
  botId: string;
  threadId: string;
  /** The turn it was lent to has started: its end forgets the login. */
  started: boolean;
  expiresAt: number;
}


export class CredentialVault {
  private readonly dataDir: string;
  private readonly keySource: () => VaultKeySource;
  private readonly now: () => number;
  private readonly cache = new Map<string, VaultDocument>();
  private readonly mcpKeyIndexes = new Map<string, McpKeyIndex>();
  /** Logins lent for one turn, by item id. Never written to disk. */
  private readonly lent = new Map<string, LentLogin>();
  private walletIssuer: WalletIssuer | null = null;
  /** One-time cards from a wallet, by purchase id, in memory only. */
  private readonly issued = new Map<string, IssuedCard>();
  private readonly issuing = new Map<string, Promise<void>>();

  constructor(dataDir: string, keySource: () => VaultKeySource, now: () => number = Date.now) {
    this.dataDir = dataDir;
    this.keySource = keySource;
    this.now = now;
  }

  private file(principalId: string): string {
    if (principalId === LOCAL_VAULT_PRINCIPAL) return join(this.dataDir, FILE);
    if (principalId === INSTALLATION_VAULT_PRINCIPAL) return join(this.dataDir, "installation", FILE);
    const botId = botIdFromVaultPrincipal(principalId);
    // Same layout as server/bots/bot-folder.ts, under this vault's dataDir so
    // tests and a real server stay isolated.
    if (botId) return join(this.dataDir, "bots", botId, FILE);
    return join(principalDir(this.dataDir, principalId), FILE);
  }

  /** #8623: the index of the items MCP server saves created, sealed with the
   * vault's key beside the vault file. One that cannot be opened is never
   * replaced by an empty one. */
  private loadMcpKeyIndex(principalId: string): McpKeyIndex {
    const cached = this.mcpKeyIndexes.get(principalId);
    if (cached) return cached;
    const key = this.key();
    const file = join(this.file(principalId), "..", MCP_KEY_INDEX_FILE);
    let raw: string;
    try {
      raw = readFileSync(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new CredentialVaultError("The credential vault could not be read.", "vault_unavailable", 503);
      const empty: McpKeyIndex = { version: 1, keys: {} };
      this.mcpKeyIndexes.set(principalId, empty);
      return empty;
    }
    try {
      const envelope = JSON.parse(raw) as { v?: unknown; iv?: unknown; tag?: unknown; data?: unknown };
      if (envelope.v !== 1 || typeof envelope.iv !== "string" || typeof envelope.tag !== "string" || typeof envelope.data !== "string") throw new Error("format");
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.iv, "base64"));
      decipher.setAAD(Buffer.from(`${MCP_KEY_INDEX_AAD_PREFIX}\0${principalId}`));
      decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
      const plain = Buffer.concat([decipher.update(Buffer.from(envelope.data, "base64")), decipher.final()]).toString("utf8");
      const index = mcpKeyIndexSchema.parse(JSON.parse(plain));
      this.mcpKeyIndexes.set(principalId, index);
      return index;
    } catch {
      throw new CredentialVaultError("The credential vault could not be decrypted on this launch.", "vault_unavailable", 503);
    }
  }

  private writeMcpKeyIndex(principalId: string, change: (keys: Record<string, McpKeyScope>) => void): void {
    const keys = { ...this.loadMcpKeyIndex(principalId).keys };
    change(keys);
    const index: McpKeyIndex = { version: 1, keys };
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key(), iv);
    cipher.setAAD(Buffer.from(`${MCP_KEY_INDEX_AAD_PREFIX}\0${principalId}`));
    const data = Buffer.concat([cipher.update(JSON.stringify(index), "utf8"), cipher.final()]);
    const envelope = { v: 1, iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") };
    const file = join(this.file(principalId), "..", MCP_KEY_INDEX_FILE);
    mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
    writeFileAtomic(file, `${JSON.stringify(envelope)}\n`, { mode: 0o600 });
    this.mcpKeyIndexes.set(principalId, index);
  }

  /** #8623: the ids of the items that saves of MCP servers of `scope` created in this vault. */
  mcpKeyIds(principalId: string, scope: McpKeyScope): string[] {
    return Object.entries(this.loadMcpKeyIndex(principalId).keys).filter(([, kept]) => kept === scope).map(([id]) => id);
  }

  /** A login (or card, contact, ...) saved in a team bot's own vault. No
   * grant is set: the first request_login on a site asks the bot's owner
   * with a card (once, or always for the bot); managers alone write this
   * store (server/routes/team-bot-vault.ts). */
  createForTeamBot(botId: string, input: VaultItemInput, extra: { source?: "local" | "1password"; onePassword?: OnePasswordRef } = {}): VaultItemListing {
    if (!BOT_ID.test(botId)) throw new CredentialVaultError("invalid bot", "invalid_bot");
    const principalId = botVaultPrincipal(botId);
    return this.create(principalId, input, extra);
  }

  private key(): Buffer {
    const source = this.keySource();
    if (source.kind !== "key") throw new CredentialVaultError(source.reason, "vault_unavailable", 503);
    return deriveKey(source.key);
  }

  /** Never an empty document in place of one that could not be opened, so
   * a wrong key can never overwrite saved items. */
  private load(principalId: string): VaultDocument {
    const cached = this.cache.get(principalId);
    if (cached) return cached;
    const key = this.key();
    const file = this.file(principalId);
    let raw: string;
    try {
      raw = readFileSync(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        const empty: VaultDocument = { version: 1, items: {} };
        this.cache.set(principalId, empty);
        return empty;
      }
      throw new CredentialVaultError("The credential vault could not be read.", "vault_unavailable", 503);
    }
    // Security: this file is the person's logins, cards and 2FA seeds. One left
    // loose (an older release, a hand chmod, a folder copied in) is put back
    // owner-only here, so it never stays readable by every local user until the
    // next save happens to rewrite it.
    tightenOwnerOnlyFile(file);
    try {
      const envelope = JSON.parse(raw) as { v?: unknown; iv?: unknown; tag?: unknown; data?: unknown };
      if (envelope.v !== 1 || typeof envelope.iv !== "string" || typeof envelope.tag !== "string" || typeof envelope.data !== "string") {
        throw new Error("format");
      }
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.iv, "base64"));
      decipher.setAAD(aad(principalId));
      decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
      const plain = Buffer.concat([decipher.update(Buffer.from(envelope.data, "base64")), decipher.final()]).toString("utf8");
      const document = documentSchema.parse(JSON.parse(plain));
      this.cache.set(principalId, document);
      return document;
    } catch {
      throw new CredentialVaultError("The credential vault could not be decrypted on this launch.", "vault_unavailable", 503);
    }
  }

  private write(principalId: string, document: VaultDocument): void {
    const key = this.key();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(aad(principalId));
    const data = Buffer.concat([cipher.update(JSON.stringify(document), "utf8"), cipher.final()]);
    const envelope = { v: 1, iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") };
    const file = this.file(principalId);
    mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
    writeFileAtomic(file, `${JSON.stringify(envelope)}\n`, { mode: 0o600 });
    this.cache.set(principalId, document);
  }

  private mutate<T>(principalId: string, change: (items: Record<string, StoredVaultItem>, purchases: Record<string, StoredPurchase>) => T): T {
    const document = this.load(principalId);
    const items = structuredClone(document.items);
    const purchases = structuredClone(document.purchases ?? {});
    const result = change(items, purchases);
    this.write(principalId, this.documentWith(document, { items, purchases }));
    return result;
  }

  /** Keep wallets and payments when a mutate only touches items/purchases.
   * Pass null for wallets or payments to clear that field. */
  private documentWith(
    document: VaultDocument,
    patch: {
      items?: Record<string, StoredVaultItem>;
      purchases?: Record<string, StoredPurchase>;
      wallets?: VaultDocument["wallets"] | null;
      payments?: PaymentsSettings | null;
    },
  ): VaultDocument {
    const items = patch.items ?? document.items;
    const purchases = patch.purchases ?? document.purchases ?? {};
    const wallets = patch.wallets === null ? undefined : (patch.wallets !== undefined ? patch.wallets : document.wallets);
    const payments = patch.payments === null ? undefined : (patch.payments !== undefined ? patch.payments : document.payments);
    return {
      version: 1,
      items,
      ...(Object.keys(purchases).length ? { purchases } : {}),
      ...(wallets && Object.keys(wallets).length ? { wallets } : {}),
      ...(payments && (payments.defaultMethod || (payments.bots && Object.keys(payments.bots).length)) ? { payments } : {}),
    };
  }

  /** Whether the vault can be opened now, and why not. */
  unavailableReason(principalId: string): string | null {
    try {
      this.load(principalId);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  list(principalId: string): VaultItemListing[] {
    const now = this.now();
    return Object.values(this.load(principalId).items)
      .map((item) => listingOf(item, now))
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  item(principalId: string, itemId: string): VaultItemListing | null {
    const item = this.load(principalId).items[itemId];
    return item ? listingOf(item, this.now()) : null;
  }

  /** 2026-10-21 (parité R10, ligne 82): the reference already saved for this
   * 1Password item, so a card that picks it again reuses it. */
  findOnePassword(principalId: string, ref: OnePasswordRef): VaultItemListing | null {
    const found = Object.values(this.load(principalId).items).find((item) => item.source === "1password"
      && item.onePassword?.via === ref.via && item.onePassword.vaultId === ref.vaultId && item.onePassword.itemId === ref.itemId);
    return found ? listingOf(found, this.now()) : null;
  }

  /** The owner's own look at a note (Settings > Credentials, "Show"). */
  revealNotes(principalId: string, itemId: string): string {
    const item = this.load(principalId).items[itemId];
    if (!item) throw new CredentialVaultError("No such item", "unknown_item", 404);
    return item.notes ?? "";
  }

  create(principalId: string, input: VaultItemInput, extra: { preserveKeyWhitespace?: boolean; mcpKey?: McpKeyScope; source?: "local" | "1password"; onePassword?: OnePasswordRef } = {}): VaultItemListing {
    const kind = (VAULT_ITEM_KINDS as readonly unknown[]).includes(input.kind ?? "login") ? (input.kind ?? "login") as VaultItemKind : null;
    if (!kind) throw new CredentialVaultError("kind must be login, apiKey, note, card, address or contact", "invalid_kind");
    const now = this.now();
    const item: StoredVaultItem = {
      id: newItemId(),
      kind,
      name: "",
      domains: [],
      source: extra.source ?? "local",
      ...(extra.onePassword ? { onePassword: extra.onePassword } : {}),
      grants: [],
      createdAt: now,
      updatedAt: now,
    };
    applyInput(item, input, true, extra.preserveKeyWhitespace);
    // #8623: the mark is written first, so an item of a server save is never
    // left without one; a mark whose item was not written names nothing.
    const scope = extra.mcpKey;
    if (!scope) return this.createItem(principalId, item, now);
    this.writeMcpKeyIndex(principalId, (keys) => { keys[item.id] = scope; });
    try {
      return this.createItem(principalId, item, now);
    } catch (error) {
      try {
        this.writeMcpKeyIndex(principalId, (keys) => { delete keys[item.id]; });
      } catch {
        // the mark of an item that does not exist is harmless
      }
      throw error;
    }
  }

  private createItem(principalId: string, item: StoredVaultItem, now: number): VaultItemListing {
    return this.mutate(principalId, (items) => {
      if (Object.keys(items).length >= MAX_VAULT_ITEMS) throw new CredentialVaultError(`At most ${MAX_VAULT_ITEMS} items`, "vault_full", 409);
      items[item.id] = item;
      return listingOf(item, now);
    });
  }

  update(principalId: string, itemId: string, input: VaultItemInput): VaultItemListing {
    const now = this.now();
    return this.mutate(principalId, (items) => {
      const item = items[itemId];
      if (!item) throw new CredentialVaultError("No such item", "unknown_item", 404);
      if (input.kind !== undefined && input.kind !== item.kind) throw new CredentialVaultError("An item keeps its kind", "invalid_kind");
      if (!secretProviderFor(item.source).writable && ["password", "totpSeed", "apiKey", "username"].some((field) => (input as Record<string, unknown>)[field] !== undefined)) {
        throw new CredentialVaultError("A 1Password item is read-only here; change it in 1Password.", "read_only");
      }
      applyInput(item, input, false);
      item.updatedAt = now;
      return listingOf(item, now);
    });
  }

  remove(principalId: string, itemId: string): boolean {
    return this.mutate(principalId, (items) => {
      if (!items[itemId]) return false;
      delete items[itemId];
      return true;
    });
  }

  /** #8623: removes an item only when saving an MCP server created it; an item the person made stays. */
  removeMcpKey(principalId: string, itemId: string): boolean {
    if (!Object.hasOwn(this.loadMcpKeyIndex(principalId).keys, itemId)) return false;
    const removed = this.remove(principalId, itemId);
    try {
      this.writeMcpKeyIndex(principalId, (keys) => { delete keys[itemId]; });
    } catch {
      // the item is gone; its mark names nothing and goes at the next removal
    }
    return removed;
  }

  /** 2026-10-29 ("This turn only" on a request card): a login the person
   * typed, lent to this bot for the turn the card resumes. It is never
   * written to disk: it lives in memory until that turn ends
   * (turnPhase "ended"), or VAULT_TURN_LEND_MS at most. */
  lend(principalId: string, input: VaultItemInput, grant: { botId: string; threadId: string }): VaultItemListing {
    if (!BOT_ID.test(grant.botId)) throw new CredentialVaultError("invalid bot", "invalid_bot");
    if (!THREAD_ID.test(grant.threadId)) throw new CredentialVaultError("A login lent for one turn needs its conversation", "invalid_thread");
    const kind = input.kind ?? "login";
    if (kind !== "login") throw new CredentialVaultError("Only a login is lent for one turn.", "invalid_kind");
    const now = this.now();
    const item: StoredVaultItem = {
      id: newItemId(),
      kind: "login",
      name: "",
      domains: [],
      source: "local",
      grants: [{ botId: grant.botId, mode: "once", threadId: grant.threadId, grantedAt: now, expiresAt: now + VAULT_TURN_LEND_MS }],
      createdAt: now,
      updatedAt: now,
    };
    applyInput(item, { ...input, kind: "login" }, true);
    this.sweepLent(now);
    this.lent.set(item.id, { principalId, item, botId: grant.botId, threadId: grant.threadId, started: false, expiresAt: now + VAULT_TURN_LEND_MS });
    return { ...listingOf(item, now), lent: true };
  }

  /** A turn of this conversation started or ended (server/index.ts, from
   * the bus). A login lent here is forgotten at the end of the first turn
   * that started after it was lent: done, failed or cancelled alike. */
  turnPhase(threadId: string, phase: "started" | "ended"): void {
    for (const [id, row] of this.lent) {
      if (row.threadId !== threadId) continue;
      if (phase === "started") row.started = true;
      else if (row.started) this.lent.delete(id);
    }
    this.sweepLent(this.now());
  }

  /** Forget every login lent in this conversation now (a card declined, a
   * conversation removed). */
  forgetLent(threadId: string): void {
    for (const [id, row] of this.lent) if (row.threadId === threadId) this.lent.delete(id);
  }

  private sweepLent(now: number): void {
    for (const [id, row] of this.lent) if (row.expiresAt <= now) this.lent.delete(id);
  }

  private lentItem(principalId: string, itemId: string): StoredVaultItem | undefined {
    const row = this.lent.get(itemId);
    if (!row || row.principalId !== principalId) return undefined;
    if (row.expiresAt <= this.now()) {
      this.lent.delete(itemId);
      return undefined;
    }
    return row.item;
  }

  /** 2026-10-29: the wallet CLIs of this install (server/wallet-issuer.ts). */
  setWalletIssuer(issuer: WalletIssuer | null): void {
    this.walletIssuer = issuer;
  }

  /** Shop Pay and Link with whether each is live here (installed and
   * signed in as the person). */
  async walletLinksLive(principalId: string): Promise<WalletLinkView> {
    let stored: VaultDocument["wallets"];
    try { stored = this.load(principalId).wallets; } catch { stored = undefined; }
    if (!this.walletIssuer) return walletLinkView(stored);
    const ready: Partial<Record<SingleUseWallet, boolean>> = {};
    for (const wallet of ["shop_pay", "link"] as const) {
      try {
        const status = await this.walletIssuer.status(wallet, principalId);
        ready[wallet] = status.installed && status.signedIn;
      } catch {
        ready[wallet] = false;
      }
    }
    return walletLinkView(stored, ready);
  }

  /** once: this conversation for VAULT_ONCE_GRANT_MS. always: the bot,
   * anywhere, until revoked. A new grant replaces the bot's earlier one. */
  grant(principalId: string, itemId: string, grant: { botId: string; mode: VaultGrantMode; threadId?: string; singleUse?: boolean }): VaultItemListing {
    if (!BOT_ID.test(grant.botId)) throw new CredentialVaultError("invalid bot", "invalid_bot");
    if (grant.mode === "once" && !(grant.threadId && THREAD_ID.test(grant.threadId))) {
      throw new CredentialVaultError("A one-time grant needs its conversation", "invalid_thread");
    }
    const now = this.now();
    return this.mutate(principalId, (items) => {
      const item = items[itemId];
      if (!item) throw new CredentialVaultError("No such item", "unknown_item", 404);
      const kept = keptAfterGrant(activeGrants(item, now), grant);
      kept.push(grant.mode === "always"
        ? { botId: grant.botId, mode: "always", grantedAt: now }
        : { botId: grant.botId, mode: "once", threadId: grant.threadId!, grantedAt: now, expiresAt: now + VAULT_ONCE_GRANT_MS, ...(grant.singleUse ? { singleUse: true } : {}) });
      item.grants = kept;
      return listingOf(item, now);
    });
  }

  /** 2026-12-15 (D-20261215-014): the secret a person typed on this bot's
   * card, kept encrypted for that bot under the card's label and given back
   * when the bot asks again by the same name. A second save from the same bot
   * under the same name replaces that item, never a duplicate. */
  saveFromCard(principalId: string, input: { botId: string; threadId: string; label: string; value: string; grant: { mode: VaultGrantMode; expiresAt?: number } }): VaultItemListing {
    if (!BOT_ID.test(input.botId)) throw new CredentialVaultError("invalid bot", "invalid_bot");
    if (input.grant.mode === "once" && !THREAD_ID.test(input.threadId)) throw new CredentialVaultError("A one-time grant needs its conversation", "invalid_thread");
    const label = text(input.label, "label", 120).trim();
    const value = text(input.value, "value", 16_384).trim();
    if (!label || !value) throw new CredentialVaultError("A label and a value are required", "invalid_field");
    const now = this.now();
    const { mode } = input.grant;
    return this.mutate(principalId, (items) => {
      // Only a local apiKey item this bot has a grant on is the card's own
      // item: a login, a card, a note or a 1Password item of the same name
      // is left untouched and a new apiKey item is made instead.
      let item = Object.values(items).find((row) => row.kind === "apiKey" && row.source === "local" && row.name.toLowerCase() === label.toLowerCase() && row.grants.some((grant) => grant.botId === input.botId));
      if (!item) {
        if (Object.keys(items).length >= MAX_VAULT_ITEMS) throw new CredentialVaultError(`At most ${MAX_VAULT_ITEMS} items`, "vault_full", 409);
        item = { id: newItemId(), kind: "apiKey", name: "", domains: [], source: "local", grants: [], createdAt: now, updatedAt: now };
        items[item.id] = item;
      }
      item.name = label;
      item.apiKey = value;
      item.fromCard = { label, savedAt: now };
      item.updatedAt = now;
      const newGrant = mode === "always"
        ? { botId: input.botId, mode: "always" as const, grantedAt: now }
        : { botId: input.botId, mode: "once" as const, threadId: input.threadId, grantedAt: now, expiresAt: input.grant.expiresAt ?? now + VAULT_ONCE_GRANT_MS };
      item.grants = [...keptAfterGrant(activeGrants(item, now), newGrant), newGrant];
      return listingOf(item, now);
    });
  }

  /** 2026-12-17 (D-20261215-014): the apiKey value of an item the person
   * granted this bot here. The by-name one-use ref and a card that picks a
   * saved item both read through here. A 1Password item is read at the hand
   * through the injected reader, a local one from the sealed document. A
   * value that leaves records when it was last used. The failure reasons
   * never name what the vault holds; the caller answers all of them with
   * its "ask with request_credential" text. */
  async grantedSecretValue(principalId: string, itemId: string, botId: string, threadId: string, readOnePassword?: OnePasswordFieldReader): Promise<{ ok: true; source: VaultSecretSource; value: string } | { ok: false; reason: "not_granted" | "unavailable" | "no_value" }> {
    let item: StoredVaultItem | undefined;
    try {
      item = this.load(principalId).items[itemId];
    } catch {
      return { ok: false, reason: "not_granted" };
    }
    if (!item || item.kind !== "apiKey" || !this.granted(principalId, item.id, botId, threadId)) return { ok: false, reason: "not_granted" };
    let value: string | null = item.apiKey ?? null;
    if (item.source === "1password" && item.onePassword) {
      const read = await secretProviderFor(item.source, readOnePassword).readField({ item, field: "apiKey" });
      if (!read.ok) return { ok: false, reason: "unavailable" };
      value = read.value;
    }
    if (!value) return { ok: false, reason: "no_value" };
    const now = this.now();
    try {
      this.mutate(principalId, (items) => {
        const current = items[item!.id];
        if (!current) return;
        current.lastUsedAt = now;
        current.lastUsedBy = botId;
        current.grants = activeGrants(current, now);
      });
    } catch {
      // the value still leaves; only "last used" is not recorded
    }
    // #8620: the source rides along so a card can refuse a password-manager
    // item where a file delivery may not carry its value.
    return { ok: true, source: item.source, value };
  }

  revoke(principalId: string, itemId: string, botId: string): VaultItemListing {
    const now = this.now();
    return this.mutate(principalId, (items) => {
      const item = items[itemId];
      if (!item) throw new CredentialVaultError("No such item", "unknown_item", 404);
      item.grants = activeGrants(item, now).filter((row) => row.botId !== botId);
      return listingOf(item, now);
    });
  }

  /** Items a bot's request names: by site (an item bound to the domain or
   * to a parent of it) or by name. Listings only. */
  find(principalId: string, query: { name?: string; domain?: string }): VaultItemListing[] {
    const domain = query.domain ? normalizeVaultDomain(query.domain) : null;
    const name = query.name?.trim().toLowerCase();
    return this.list(principalId).filter((item) =>
      (domain && vaultDomainMatches(item.domains, bindingUrl(domain))) ||
      (name && item.name.toLowerCase().includes(name)));
  }

  /** Whether this bot may use the item in this conversation now. */
  granted(principalId: string, itemId: string, botId: string, threadId: string): boolean {
    const item = this.load(principalId).items[itemId] ?? this.lentItem(principalId, itemId);
    if (!item) return false;
    return activeGrants(item, this.now()).some((grant) => grant.botId === botId && (grant.mode === "always" || grant.threadId === threadId));
  }

  /** Whether this bot may use any item in this conversation now: its own
   * page scripts are then off in its browser (server/browser/browser-runtime.ts). A
   * vault that cannot be opened counts as armed, the safe side. */
  armed(principalId: string, botId: string, threadId: string): boolean {
    let items: Record<string, StoredVaultItem>;
    try {
      items = this.load(principalId).items;
    } catch {
      return true;
    }
    const now = this.now();
    if ([...this.lent.values()].some((row) => row.principalId === principalId && row.botId === botId && row.threadId === threadId && row.expiresAt > now)) return true;
    return Object.values(items).some((item) => activeGrants(item, now).some((grant) => grant.botId === botId && (grant.mode === "always" || grant.threadId === threadId)));
  }

  /** The value to fill, only for a granted bot and a page whose top-level
   * URL is on one of the item's sites. Marks the item used. The caller must
   * never put the value in a tool result, a message or a log. */
  async resolveForFill(
    principalId: string,
    request: { handle: unknown; field: VaultFillField; botId: string; threadId: string; pageUrl: string; form?: string },
    readOnePassword?: OnePasswordFieldReader,
    readCodes?: MailCodeReader,
  ): Promise<FillResolution> {
    // a Shop Pay or Link one-time card, named by its purchase (2026-10-29)
    const walletPurchase = purchaseIdFromWalletHandle(request.handle);
    if (walletPurchase) return this.resolveWalletCard(principalId, walletPurchase, request);
    const itemId = itemIdFromHandle(request.handle);
    let item: StoredVaultItem | undefined;
    try {
      item = itemId ? this.load(principalId).items[itemId] ?? this.lentItem(principalId, itemId) : undefined;
    } catch (error) {
      return { ok: false, code: "unavailable", message: error instanceof Error ? error.message : "The credential vault is unavailable." };
    }
    if (!item) return { ok: false, code: "unknown_item", message: "No saved credential has this handle (a login lent for one turn ends with that turn). Call request_login to ask the person for one." };
    if (isPaymentFillField(request.field)) return this.resolvePayment(principalId, item, { ...request, field: request.field });
    if (!this.granted(principalId, item.id, request.botId, request.threadId)) {
      return { ok: false, code: "not_granted", message: `You are not allowed to use ${botName(item)} here. Call request_login so the person can allow it.` };
    }
    if (!item.domains.length || !vaultDomainMatches(item.domains, request.pageUrl)) {
      // The page's host, as the bot can name it to request_login: the person
      // then decides on the card whether this login also fills there.
      let host = "";
      try { host = new URL(request.pageUrl).host; } catch { host = ""; }
      return { ok: false, code: "wrong_origin", message: `${botName(item)} is only filled on ${item.domains.join(", ") || "its own sites"} over https, and this page is not one of them. Nothing was filled.${host ? ` If this is where the same account signs in, call request_login with domain ${host} so the person can allow it there.` : ""}` };
    }
    // Every value leaves through the provider of the item's source (server/vault/providers.ts).
    const provider = secretProviderFor(item.source, readOnePassword);
    let value: string | null = null;
    if (item.source === "1password" && item.onePassword && request.field !== "totp") {
      const read = await provider.readField({ item, field: request.field });
      if (!read.ok) {
        return { ok: false, code: "unavailable", message: read.reason === "error" ? "1Password did not answer. Nothing was filled." : "1Password is not available on this computer right now. Nothing was filled." };
      }
      value = read.value;
    } else if (request.field === "username" || request.field === "password" || request.field === "apiKey") {
      const read = await localSecretProvider().readField({ item, field: request.field });
      value = read.ok ? read.value : null;
    } else if (request.field === "totp") {
      const params = item.totpSeed ? parseTotpSeed(item.totpSeed) : null;
      value = params ? totp(params, this.now()) : null;
      if (!value && item.source === "1password" && item.onePassword && readOnePassword) {
        const read = await provider.readField({ item, field: "totp" });
        if (read.ok && read.value) value = read.value;
      }
      // last, the code the login's sender emailed for this sign-in (upstream #5291)
      if (!value && readCodes && item.mailFrom) value = await mailCodeFor(readCodes, item, request, () => this.now());
    }
    if (!value) return { ok: false, code: "no_value", message: `${botName(item)} has no ${request.field === "totp" ? "one-time code" : request.field} saved${request.field === "totp" ? mailCodeMissing(item) : ""}. Nothing was filled.` };
    const now = this.now();
    try {
      this.mutate(principalId, (items) => {
        const current = items[item.id];
        if (current) {
          current.lastUsedAt = now;
          current.lastUsedBy = request.botId;
          current.grants = activeGrants(current, now);
          // a single-use grant: this sign-in's window starts at its first fill
          for (const row of current.grants) {
            if (row.singleUse && row.usedAt === undefined && row.botId === request.botId && row.threadId === request.threadId) {
              row.usedAt = now;
              row.expiresAt = Math.min(row.expiresAt ?? now, now + VAULT_SINGLE_USE_MS);
            }
          }
        }
      });
    } catch {
      // the fill still happens; only "last used" is not recorded
    }
    return { ok: true, value, item: listingOf(item, now), field: request.field };
  }

  /** Fill a granted field into the computer's focused form control. No page
   * origin check: the person already allowed the login for this bot. The
   * caller types the value (server/computer/computer-credential-fill.ts) and must
   * never put it in a tool result, transcript, memory or log. */
  async resolveForComputerFill(
    principalId: string,
    request: { handle: unknown; field: VaultFillField; botId: string; threadId: string },
    readOnePassword?: OnePasswordFieldReader,
    readCodes?: MailCodeReader,
  ): Promise<FillResolution> {
    // Reuse the browser path with a synthetic https URL that matches the
    // item's first site when one is bound; unbound notes refuse.
    let item: StoredVaultItem | undefined;
    const itemId = itemIdFromHandle(request.handle);
    try {
      item = itemId ? this.load(principalId).items[itemId] ?? this.lentItem(principalId, itemId) : undefined;
    } catch (error) {
      return { ok: false, code: "unavailable", message: error instanceof Error ? error.message : "The credential vault is unavailable." };
    }
    if (!item) return { ok: false, code: "unknown_item", message: "No saved credential has this handle. Call request_login to ask the person for one." };
    const pageUrl = item.domains[0] ? bindingUrl(item.domains[0]) : "https://computer.local/";
    if (!item.domains.length && (item.kind === "login" || item.kind === "apiKey")) {
      return { ok: false, code: "wrong_origin", message: `${botName(item)} has no site bound; nothing was filled on the computer.` };
    }
    return this.resolveForFill(principalId, { ...request, pageUrl }, readOnePassword, readCodes);
  }

  /** 2026-10-26: the API key to send on a bot's HTTP request
   * (server/vault/credential-http.ts), only for an API key the person set to be
   * sent by Sagax, a bot allowed here, and a URL on one of the item's sites
   * (and under its base path). Marks the item used. The caller must never
   * put the value in a tool result, a message, an error or a log. */
  async resolveForRequest(
    principalId: string,
    request: { handle: unknown; botId: string; threadId: string; url: string },
    readOnePassword?: OnePasswordFieldReader,
  ): Promise<RequestResolution> {
    const itemId = itemIdFromHandle(request.handle);
    let item: StoredVaultItem | undefined;
    try {
      item = itemId ? this.load(principalId).items[itemId] : undefined;
    } catch (error) {
      return { ok: false, code: "unavailable", message: error instanceof Error ? error.message : "The credential vault is unavailable." };
    }
    if (!item) return { ok: false, code: "unknown_item", message: "No saved API key has this handle. Call request_login with the API's host so the person can allow one." };
    if (item.kind !== "apiKey" || !item.injection) {
      return { ok: false, code: "not_injectable", message: `${botName(item)} is not an API key Sagax sends on requests. The person turns that on in Settings > Vault (How Sagax sends it).` };
    }
    if (!this.granted(principalId, item.id, request.botId, request.threadId)) {
      return { ok: false, code: "not_granted", message: `You are not allowed to use ${botName(item)} here. Call request_login with the API's host so the person can allow it.` };
    }
    if (!item.domains.length || !vaultDomainMatches(item.domains, request.url) || !underBasePath(item.injection, request.url)) {
      return { ok: false, code: "wrong_origin", message: `${botName(item)} is only sent to ${item.domains.map((domain) => `${domain}${item!.injection?.basePath ?? ""}`).join(", ") || "its own sites"} over https, and this URL is not one of them. Nothing was sent.` };
    }
    let value: string | null = item.apiKey ?? null;
    if (item.source === "1password" && item.onePassword) {
      const read = await secretProviderFor(item.source, readOnePassword).readField({ item, field: "apiKey" });
      if (!read.ok) {
        return { ok: false, code: "unavailable", message: read.reason === "error" ? "1Password did not answer. Nothing was sent." : "1Password is not available on this computer right now. Nothing was sent." };
      }
      value = read.value;
    }
    if (!value) return { ok: false, code: "no_value", message: `${botName(item)} has no API key saved. Nothing was sent.` };
    const now = this.now();
    try {
      this.mutate(principalId, (items) => {
        const current = items[item!.id];
        if (current) {
          current.lastUsedAt = now;
          current.lastUsedBy = request.botId;
          current.grants = activeGrants(current, now);
        }
      });
    } catch {
      // the request still goes; only "last used" is not recorded
    }
    return {
      ok: true,
      value,
      injection: { ...item.injection },
      ...(item.username ? { username: item.username } : {}),
      domains: [...item.domains],
      label: item.source === "1password" ? "a 1Password API key" : item.name,
    };
  }

  /** 2026-10-26: the command variables the person exposed to this bot
   * (an API key with a variable name, allowed for this bot in this
   * conversation), read again for every command. 1Password items are left
   * out (their value is read only at use, with 1Password's own approval). */
  commandVariables(principalId: string, botId: string, threadId: string): Record<string, string> {
    let items: Record<string, StoredVaultItem>;
    try {
      items = this.load(principalId).items;
    } catch {
      return {};
    }
    const now = this.now();
    const out: Record<string, string> = {};
    for (const item of Object.values(items).sort((left, right) => left.createdAt - right.createdAt)) {
      if (item.kind !== "apiKey" || !secretProviderFor(item.source).commandVisible || !item.commandVariable || !item.apiKey) continue;
      if (!activeGrants(item, now).some((grant) => grant.botId === botId && (grant.mode === "always" || grant.threadId === threadId))) continue;
      if (!(item.commandVariable in out)) out[item.commandVariable] = item.apiKey;
    }
    return out;
  }

  /** Whether this bot may send at least one API key of this person here:
   * its agents tools then list vault_http_request. */
  injectable(principalId: string, botId: string, threadId: string): boolean {
    let items: Record<string, StoredVaultItem>;
    try {
      items = this.load(principalId).items;
    } catch {
      return false;
    }
    const now = this.now();
    return Object.values(items).some((item) => item.kind === "apiKey" && item.injection && item.domains.length > 0
      && activeGrants(item, now).some((grant) => grant.botId === botId && (grant.mode === "always" || grant.threadId === threadId)));
  }

  /** Items read from another manager's file (Settings > Credentials,
   * Import), in one write: new ones created, ones that match a saved item
   * merged or left out (shared/credential-vault-transfer.ts
   * planVaultImport). An item the vault refuses is counted by its
   * position, never echoed. */
  importItems(principalId: string, input: readonly VaultTransferItem[], mode: VaultDuplicateMode): VaultImportOutcome {
    const now = this.now();
    return this.mutate(principalId, (items) => {
      const existing = Object.values(items).map((item) => ({ id: item.id, kind: item.kind, name: item.name, ...(item.username ? { username: item.username } : {}), domains: item.domains, source: item.source }));
      const plan = planVaultImport(input, existing, mode, MAX_VAULT_ITEMS - Object.keys(items).length);
      const outcome: VaultImportOutcome = { created: 0, merged: 0, duplicates: plan.duplicates, inFile: plan.inFile, overLimit: plan.overLimit, refused: 0 };
      for (const entry of plan.create) {
        const item: StoredVaultItem = { id: newItemId(), kind: entry.kind, name: "", domains: [], source: "local", grants: [], createdAt: now, updatedAt: now };
        try {
          applyInput(item, { name: entry.name, domains: entry.domains, username: entry.username, password: entry.password, totpSeed: entry.totpSeed, apiKey: entry.apiKey, notes: entry.notes }, true);
        } catch {
          outcome.refused++;
          continue;
        }
        items[item.id] = item;
        outcome.created++;
      }
      for (const { id, item: entry } of plan.merge) {
        const current = items[id];
        if (!current) continue;
        const next = structuredClone(current);
        try {
          // a bot allowed on this item never gains a site from a file
          applyInput(next, mergePatch(current, entry, { keepSites: activeGrants(current, now).length > 0 }), false);
        } catch {
          outcome.refused++;
          continue;
        }
        next.updatedAt = now;
        items[id] = next;
        outcome.merged++;
      }
      return outcome;
    });
  }

  /** The person's own items with their values, for an export file the
   * person asked for (the route checks a fresh sign-in or their security
   * key first). A 1Password item holds no value here and is left out.
   * Only what the format holds leaves the vault: Chrome CSV takes logins
   * without their one-time code seed. */
  exportItems(principalId: string, format: VaultExportFormat): { items: VaultTransferItem[]; onePassword: number; notInFormat: number; totpNotInFormat: number } {
    const all = Object.values(this.load(principalId).items).sort((left, right) => left.name.localeCompare(right.name));
    const items: VaultTransferItem[] = [];
    let onePassword = 0;
    let notInFormat = 0;
    let totpNotInFormat = 0;
    for (const item of all) {
      if (item.source !== "local") {
        onePassword++;
        continue;
      }
      if (item.kind === "card" || item.kind === "address" || item.kind === "contact" || (format === "chrome-csv" && item.kind !== "login")) {
        notInFormat++;
        continue;
      }
      if (format === "chrome-csv" && item.totpSeed) totpNotInFormat++;
      items.push({
        kind: item.kind,
        name: item.name,
        domains: [...item.domains],
        ...(item.username ? { username: item.username } : {}),
        ...(item.password ? { password: item.password } : {}),
        ...(item.totpSeed && format !== "chrome-csv" ? { totpSeed: item.totpSeed } : {}),
        ...(item.apiKey ? { apiKey: item.apiKey } : {}),
        ...(item.notes ? { notes: item.notes } : {}),
      });
    }
    return { items, onePassword, notInFormat, totpNotInFormat };
  }

  /** The owner's own look at one secret (Settings, or Face ID on the phone).
   * Never a bot, never a log. */
  reveal(principalId: string, itemId: string, field: unknown): string {
    if (typeof field !== "string" || !(REVEAL_FIELDS as readonly string[]).includes(field)) {
      throw new CredentialVaultError("Nothing to show.", "invalid_field");
    }
    const item = this.load(principalId).items[itemId];
    if (!item) throw new CredentialVaultError("No such item", "unknown_item", 404);
    if (field === "password") return item.password ?? "";
    if (field === "apiKey") return item.apiKey ?? "";
    if (field === "notes") return item.notes ?? "";
    if (field === "pan") {
      if (!item.card) throw new CredentialVaultError("This item has no card number.", "no_value");
      return item.card.pan;
    }
    if (!item.card) throw new CredentialVaultError("This item has no security code.", "no_value");
    return item.card.cvv;
  }

  /** Purchases still waiting on the person, newest first. No card number. */
  pendingPurchases(principalId: string): PurchaseListing[] {
    const document = this.load(principalId);
    return Object.values(document.purchases ?? {})
      .filter((row) => row.status === "pending")
      .sort((left, right) => right.createdAt - left.createdAt)
      .map((row) => this.purchaseListing(document, row));
  }

  /** Shop Pay and Link as the person connected them. No card number, no session. */
  walletLinks(principalId: string): WalletLinkView {
    try {
      return walletLinkView(this.load(principalId).wallets);
    } catch {
      return walletLinkView(undefined);
    }
  }

  /** The person turns a wallet they already have on or off. Nothing is charged. */
  chooseWallet(principalId: string, wallet: unknown, chosen: boolean): WalletLinkView {
    if (!isSingleUseWallet(wallet)) throw new CredentialVaultError("wallet must be shop_pay or link", "unknown_wallet");
    const document = structuredClone(this.load(principalId));
    const wallets = document.wallets ? { ...document.wallets } : {};
    if (chosen) wallets[wallet] = { chosen: true };
    else delete wallets[wallet];
    // Drop a default that pointed at a wallet the person just turned off.
    let payments: PaymentsSettings | null | undefined = document.payments;
    if (!chosen && payments?.defaultMethod?.type === "wallet" && payments.defaultMethod.wallet === wallet) {
      const rest: PaymentsSettings = {};
      if (payments.bots) rest.bots = payments.bots;
      payments = rest.bots && Object.keys(rest.bots).length ? rest : null;
    }
    const next = this.documentWith(document, {
      wallets: Object.keys(wallets).length ? wallets : null,
      ...(payments !== undefined ? { payments } : {}),
    });
    this.write(principalId, next);
    return walletLinkView(next.wallets);
  }

  /** Default method and per-bot allowances. Never a card number. */
  paymentsSettings(principalId: string): PaymentsSettings {
    try {
      return structuredClone(this.load(principalId).payments ?? {});
    } catch {
      return {};
    }
  }

  /** Patch payments settings. null defaultMethod clears it; bot id → null removes that row. */
  setPaymentsSettings(principalId: string, patch: unknown): PaymentsSettings {
    const document = structuredClone(this.load(principalId));
    const merged = mergePaymentsSettings(document.payments, patch);
    if (typeof merged === "string") throw new CredentialVaultError(merged, "invalid_payments");
    if (merged.defaultMethod) {
      const ok = this.methodAvailable(document, merged.defaultMethod);
      if (!ok) throw new CredentialVaultError("That payment method is not available.", "unknown_method", 404);
    }
    const next = this.documentWith(document, { payments: merged });
    this.write(principalId, next);
    return structuredClone(next.payments ?? {});
  }

  /** Cards and connected wallets the Payments screen can pick. */
  paymentMethods(principalId: string): PaymentMethodListing[] {
    const document = this.load(principalId);
    const def = document.payments?.defaultMethod;
    const rows: PaymentMethodListing[] = [];
    for (const item of Object.values(document.items)) {
      if (item.kind !== "card" || !item.card) continue;
      const ref: PaymentMethodRef = { type: "card", cardId: item.id };
      rows.push({
        id: methodKey(ref),
        type: "card",
        label: item.name,
        detail: `${item.card.brand} ···· ${item.card.last4}`,
        brand: item.card.brand,
        last4: item.card.last4,
        isDefault: methodEquals(def, ref),
      });
    }
    const wallets = walletLinkView(document.wallets);
    for (const wallet of ["shop_pay", "link"] as const) {
      if (!wallets[wallet].chosen) continue;
      const ref: PaymentMethodRef = { type: "wallet", wallet };
      rows.push({
        id: methodKey(ref),
        type: "wallet",
        label: walletName(wallet),
        detail: wallets[wallet].ready ? "Connected" : `Not live yet: ${wallets[wallet].missing}`,
        brand: "wallet",
        wallet,
        isDefault: methodEquals(def, ref),
        ready: wallets[wallet].ready,
      });
    }
    return rows;
  }

  /** Approved spend for this bot in the UTC month of `at`, same currency. */
  monthSpend(principalId: string, botId: string, currency: string, at: number): string {
    const month = utcMonthKey(at);
    const document = this.load(principalId);
    const amounts: string[] = [];
    for (const row of Object.values(document.purchases ?? {})) {
      if (row.botId !== botId || row.currency !== currency) continue;
      if (row.status !== "once" && row.status !== "always") continue;
      if (utcMonthKey(row.answeredAt ?? row.createdAt) !== month) continue;
      amounts.push(row.amount);
    }
    return sumAmounts(amounts);
  }

  private methodAvailable(document: VaultDocument, method: PaymentMethodRef): boolean {
    if (method.type === "card") {
      const item = document.items[method.cardId];
      return Boolean(item && item.kind === "card" && item.card);
    }
    return Boolean(document.wallets?.[method.wallet]?.chosen);
  }

  /** Ask the person to approve a payment. The page's own address is the
   * merchant site: the bot does not choose where the number is typed. */
  openPurchase(principalId: string, input: {
    botId: string; threadId: string; merchant?: string; pageUrl: string;
    amount: unknown; currency: unknown; cardId?: string; wallet?: SingleUseWallet; addressId?: string; contactId?: string;
    items?: PurchaseItem[]; flights?: PurchaseFlightLeg[]; category?: PurchaseCategory;
  }): { already: boolean; listing: PurchaseListing; note: string } {
    if (!BOT_ID.test(input.botId)) throw new CredentialVaultError("invalid bot", "invalid_bot");
    if (!THREAD_ID.test(input.threadId)) throw new CredentialVaultError("invalid conversation", "invalid_thread");
    const domain = domainOfPage(input.pageUrl);
    if (!domain) throw new CredentialVaultError("The page is not a site a card can be filled on.", "invalid_domains");
    // App Store 3.1.5(a): never digital content used inside Sagax; real goods and services as before
    const digital = inAppDigitalPurchaseRefusal({ category: input.category, merchant: input.merchant, pageUrl: input.pageUrl, items: input.items });
    if (digital) throw new CredentialVaultError(digital, "in_app_digital", 422);
    const amount = parseAmount(input.amount);
    const currency = parseCurrency(input.currency);
    if (!amount || !currency) throw new CredentialVaultError("amount and currency are required", "invalid_amount");
    if (input.wallet && !isSingleUseWallet(input.wallet)) throw new CredentialVaultError("wallet must be shop_pay or link", "unknown_wallet");
    // When the bot omits the instrument, use the person's default method.
    let cardId = input.cardId;
    let wallet = input.wallet;
    if (!wallet && !cardId) {
      const def = this.paymentsSettings(principalId).defaultMethod;
      if (def?.type === "card") cardId = def.cardId;
      else if (def?.type === "wallet") wallet = def.wallet;
    }
    if (!wallet && !cardId) throw new CredentialVaultError("request_purchase needs a card or Shop Pay or Link, or a default method in Settings > Vault > Payments.", "invalid_item");
    if (wallet && !this.walletLinks(principalId)[wallet].chosen) {
      throw new CredentialVaultError(requestSingleUseToken({
        wallet, chosen: false, approval: "once", merchant: input.merchant, amount, currency,
      }).prompt, "not_connected");
    }
    const now = this.now();
    const settings = this.paymentsSettings(principalId);
    const blocked = allowanceRefusal({
      settings,
      botId: input.botId,
      amount,
      domain,
      monthSpent: this.monthSpend(principalId, input.botId, currency, now),
      currency,
    });
    if (blocked) throw new CredentialVaultError(blocked, "allowance", 422);
    return this.mutate(principalId, (items, purchases) => {
      const card = wallet ? undefined : items[cardId ?? ""];
      if (!wallet && (!card || card.kind !== "card" || !card.card)) throw new CredentialVaultError("No such card", "unknown_item", 404);
      if (input.addressId) {
        const address = items[input.addressId];
        if (!address || address.kind !== "address") throw new CredentialVaultError("No such address", "unknown_item", 404);
      }
      if (input.contactId) {
        const contact = items[input.contactId];
        if (!contact || contact.kind !== "contact") throw new CredentialVaultError("No such contact", "unknown_item", 404);
      }
      const sameInstrument = (row: StoredPurchase) => wallet
        ? row.wallet === wallet && !row.cardId
        : row.cardId === cardId && !row.wallet;
      // the same approval only for the same amount, currency and cart (review of #956)
      const cart = cartKey(input.items, input.flights);
      const live = Object.values(purchases).find((row) => purchaseCovers(row, input.botId, input.threadId, domain, now) && sameInstrument(row)
        && row.amount === amount && row.currency === currency && cartKey(row.items, row.flights) === cart && row.cardFilledAt === undefined);
      if (live && live.status !== "pending") {
        const listing = this.purchaseListing({ items }, live);
        if (live.wallet) {
          return { already: true, listing, note: requestSingleUseToken({ wallet: live.wallet, chosen: true, approval: "once", merchant: live.merchant, amount: live.amount, currency: live.currency, ...this.fillHandleFor(live) }).prompt };
        }
        return { already: true, listing, note: purchaseBotNote("once", { merchant: live.merchant, amount: live.amount, currency: live.currency, handle: vaultHandle(card!.id) }) };
      }
      for (const row of Object.values(purchases)) {
        if (row.status === "pending" && row.botId === input.botId && row.domain === domain && sameInstrument(row)) delete purchases[row.id];
      }
      let merchant = visibleText(input.merchant ?? "").slice(0, 80) || domain;
      if (wallet) merchant = redactCardNumbers(merchant).replace(/\[card\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || domain;
      const id = newPurchaseId(purchases);
      const row: StoredPurchase = {
        id, botId: input.botId, threadId: input.threadId, merchant, domain, amount, currency,
        ...(wallet ? { wallet } : { cardId: card!.id }),
        ...(input.addressId ? { addressId: input.addressId } : {}), ...(input.contactId ? { contactId: input.contactId } : {}),
        ...(input.items?.length ? { items: input.items } : {}), ...(input.flights?.length ? { flights: input.flights } : {}),
        status: "pending", createdAt: now,
      };
      purchases[id] = row;
      const listing = this.purchaseListing({ items }, row);
      const note = wallet
        ? requestSingleUseToken({ wallet, chosen: true, approval: "pending", merchant, amount, currency }).prompt
        : `Sagax purchase update: ${listing.title} ${listing.line} Nothing was charged. Wait for the person to allow it, then call fill_credential. You never receive the card number.`;
      return { already: false, listing, note };
    });
  }

  /** The person's answer: deny, this time, or always for this bot on this
   * site. #2091 (decided 2026-11-05): `always` approves this purchase like
   * `once` and keeps the site in the bot's allowance (`alwaysMerchants`,
   * Settings > Vault > Payments), so the next purchase there is approved as
   * it opens; the card then says by what. */
  answerPurchase(principalId: string, purchaseId: string, decision: unknown, via?: string): { listing: PurchaseListing; note: string } {
    if (decision !== "deny" && decision !== "once" && decision !== "always") {
      throw new CredentialVaultError("decision must be deny, once or always", "invalid_decision");
    }
    const now = this.now();
    const name = via ? visibleText(via).slice(0, 80) : "";
    const approval = decision === "always" ? "once" : decision;
    const answered = this.mutate(principalId, (items, purchases) => {
      const row = purchases[purchaseId];
      if (!row || row.status !== "pending") throw new CredentialVaultError("This purchase was already answered.", "not_pending", 409);
      row.status = approval === "deny" ? "denied" : approval;
      row.answeredAt = now;
      if (approval === "once") row.expiresAt = now + VAULT_ONCE_GRANT_MS;
      if (name) row.via = name;
      const listing = this.purchaseListing({ items }, row);
      const standing = { botId: row.botId, domain: row.domain };
      if (row.wallet) {
        return { standing, listing, note: requestSingleUseToken({ wallet: row.wallet, chosen: true, approval, merchant: row.merchant, amount: row.amount, currency: row.currency, ...this.fillHandleFor(row) }).prompt };
      }
      const handle = approval === "deny" || !row.cardId ? undefined : vaultHandle(row.cardId);
      return { standing, listing, note: purchaseBotNote(approval, { merchant: row.merchant, amount: row.amount, currency: row.currency, ...(handle ? { handle } : {}) }) };
    });
    if (decision === "always") {
      const current = this.paymentsSettings(principalId).bots?.[answered.standing.botId]?.alwaysMerchants ?? [];
      if (!current.includes(answered.standing.domain)) {
        this.setPaymentsSettings(principalId, { bots: { [answered.standing.botId]: { alwaysMerchants: [...current, answered.standing.domain].slice(-50) } } });
      }
    }
    return { listing: answered.listing, note: answered.note };
  }

  /** The person's standing Always allow for this bot on this page's site
   * (#2091): the words the card shows as who answered, or null. */
  standingPurchaseGrant(principalId: string, botId: string, pageUrl: string): string | null {
    const domain = domainOfPage(pageUrl);
    if (!domain) return null;
    const merchant = standingPurchaseMerchant(this.paymentsSettings(principalId), botId, domain);
    return merchant ? `your Always allow for ${merchant}` : null;
  }

  /** The shop confirmed the order (record_purchase): the receipt goes on
   * the purchase that let the bot pay on this site, and a purchase allowed
   * once is closed by it. Null when no approved purchase covers the page. */
  recordPurchase(principalId: string, input: {
    botId: string; threadId: string; pageUrl: string; orderRef?: string; total?: string; items?: PurchaseItem[]; flights?: PurchaseFlightLeg[]; tracking?: TrackingInput;
  }): PurchaseListing | null {
    const domain = domainOfPage(input.pageUrl);
    if (!domain) return null;
    const now = this.now();
    return this.mutate(principalId, (items, purchases) => {
      const rows = Object.values(purchases)
        .filter((candidate) => candidate.receipt === undefined && candidate.status === "once" && candidate.botId === input.botId
          && candidate.threadId === input.threadId && candidate.domain === domain && (candidate.answeredAt ?? 0) + VAULT_ONCE_GRANT_MS * 4 > now)
        .sort((a, b) => (b.answeredAt ?? 0) - (a.answeredAt ?? 0));
      // a wallet purchase whose one-time card was typed is closed the same way
      const row = rows.find((candidate) => !candidate.wallet || candidate.cardFilledAt !== undefined);
      if (!row) {
        const walletRow = rows.find((candidate) => candidate.wallet);
        if (walletRow?.wallet) {
          throw new CredentialVaultError(requestSingleUseToken({
            wallet: walletRow.wallet, chosen: true, approval: "once", merchant: walletRow.merchant, amount: walletRow.amount, currency: walletRow.currency, ...this.fillHandleFor(walletRow),
          }).prompt, this.walletIssuer ? "card_not_filled" : "provider_unconfigured");
        }
        return null;
      }
      const orderRef = input.orderRef ? visibleText(input.orderRef).slice(0, 64) : "";
      row.receipt = {
        at: now,
        ...(orderRef ? { orderRef } : {}),
        ...(input.total ? { total: input.total } : {}),
        ...(input.items?.length ? { items: input.items } : {}),
        ...(input.flights?.length ? { flights: input.flights } : {}),
      };
      // a parcel is followed from here; a flight has none
      const flown = Boolean(row.flights?.length || input.flights?.length);
      if (input.tracking || !flown) row.tracking = { ...(input.tracking ?? { step: "ordered" }), updatedAt: now };
      // closed: the next payment asks again
      row.expiresAt = now;
      return this.purchaseListing({ items }, row);
    });
  }

  /** update_order_tracking: the bot says where an order it recorded is now.
   * By order number among this bot's orders for this person, else the
   * latest order of this conversation. Null when none matches. */
  updateTracking(principalId: string, input: { botId: string; threadId: string; orderRef?: string; tracking: TrackingInput }): PurchaseListing | null {
    const now = this.now();
    return this.mutate(principalId, (items, purchases) => {
      const ordered = Object.values(purchases)
        .filter((row) => row.receipt !== undefined && row.botId === input.botId)
        .sort((a, b) => (b.receipt?.at ?? 0) - (a.receipt?.at ?? 0));
      const wanted = input.orderRef?.trim().toLowerCase();
      const row = wanted
        ? ordered.find((candidate) => candidate.receipt?.orderRef?.toLowerCase() === wanted)
        : ordered.find((candidate) => candidate.threadId === input.threadId);
      if (!row) return null;
      // a field the bot did not repeat keeps what it said before
      const before = row.tracking;
      row.tracking = {
        ...(before ? { carrier: before.carrier, number: before.number, url: before.url, eta: before.eta } : {}),
        ...input.tracking,
        updatedAt: now,
      };
      for (const key of ["carrier", "number", "url", "eta", "note"] as const) if (row.tracking[key] === undefined) delete row.tracking[key];
      return this.purchaseListing({ items }, row);
    });
  }

  /** One purchase as the owner sees it, or undefined. No card number. */
  purchaseById(principalId: string, purchaseId: string): PurchaseListing | undefined {
    const document = this.load(principalId);
    const row = document.purchases?.[purchaseId];
    return row ? this.purchaseListing(document, row) : undefined;
  }

  /** Every purchase kept, newest first. No card number. */
  listPurchases(principalId: string): PurchaseListing[] {
    const document = this.load(principalId);
    return Object.values(document.purchases ?? {}).sort((a, b) => b.createdAt - a.createdAt).map((row) => this.purchaseListing(document, row));
  }

  private purchaseListing(document: { items: Record<string, StoredVaultItem> }, row: StoredPurchase): PurchaseListing {
    const card = row.cardId ? document.items[row.cardId] : undefined;
    const address = row.addressId ? document.items[row.addressId] : undefined;
    const contact = row.contactId ? document.items[row.contactId] : undefined;
    const text = purchaseCardText({
      merchant: row.merchant,
      amount: row.amount,
      currency: row.currency,
      last4: row.wallet ? "" : (card?.card?.last4 ?? "••••"),
      brand: card?.card?.brand ?? "card",
      ...(row.wallet ? { wallet: row.wallet } : {}),
      ...(address ? { addressName: address.name } : {}),
      ...(row.items ? { items: row.items } : {}),
      ...(row.flights ? { flights: row.flights } : {}),
    });
    return {
      id: row.id, botId: row.botId, threadId: row.threadId, merchant: row.merchant, domain: row.domain,
      amount: row.amount, currency: row.currency,
      cardName: row.wallet ? walletName(row.wallet) : (card?.name ?? "Card"),
      cardLast4: row.wallet ? "" : (card?.card?.last4 ?? ""),
      cardBrand: card?.card?.brand ?? "card",
      ...(row.wallet ? { wallet: row.wallet } : {}),
      ...(address ? { addressName: address.name } : {}),
      ...(contact ? { contactName: contact.name } : {}),
      status: row.status, ...(row.via ? { via: row.via } : {}), createdAt: row.createdAt,
      title: text.title, line: text.line,
      ...(row.items ? { items: row.items } : {}), ...(row.flights ? { flights: row.flights } : {}),
      ...(row.receipt?.orderRef ? { orderRef: row.receipt.orderRef } : {}), ...(row.receipt ? { doneAt: row.receipt.at } : {}),
      ...(row.receipt ? {
        receipt: {
          ...(row.receipt.orderRef ? { orderRef: row.receipt.orderRef } : {}), ...(row.receipt.total ? { total: row.receipt.total } : {}),
          ...(row.receipt.items ? { items: row.receipt.items } : {}), ...(row.receipt.flights ? { flights: row.receipt.flights } : {}),
        },
      } : {}),
      ...(row.receipt?.total && row.receipt.total !== row.amount ? { mismatch: true } : {}),
      ...(row.tracking ? { tracking: row.tracking } : {}),
    };
  }

  private resolvePayment(
    principalId: string,
    item: StoredVaultItem,
    request: { field: PaymentFillField; botId: string; threadId: string; pageUrl: string; form?: string },
  ): FillResolution {
    const domain = domainOfPage(request.pageUrl);
    const now = this.now();
    const formKey = paymentFormKey(request.pageUrl, request.form);
    let purchase: StoredPurchase | undefined;
    try {
      purchase = Object.values(this.load(principalId).purchases ?? {}).find((row) => {
        if (!purchaseCovers(row, request.botId, request.threadId, domain ?? "", now)) return false;
        // used at the first payment field: then only that form on that page,
        // each field once, for a few minutes
        if (row.cardFilledAt !== undefined && (row.cardFilledAt + PURCHASE_FORM_MS <= now || row.formKey !== formKey
          || (row.filledFields ?? []).includes(request.field))) return false;
        if (request.field.startsWith("card")) return row.cardId === item.id;
        if (request.field.startsWith("address")) return row.addressId === item.id;
        return row.contactId === item.id;
      });
    } catch (error) {
      return { ok: false, code: "unavailable", message: error instanceof Error ? error.message : "The credential vault is unavailable." };
    }
    if (!purchase) {
      if (request.field.startsWith("card")) {
        try {
          const walletRow = Object.values(this.load(principalId).purchases ?? {}).find((row) => Boolean(row.wallet) && purchaseCovers(row, request.botId, request.threadId, domain ?? "", now));
          if (walletRow?.wallet) {
            return {
              ok: false,
              code: "not_granted",
              message: requestSingleUseToken({ wallet: walletRow.wallet, chosen: true, approval: "once", merchant: walletRow.merchant, amount: walletRow.amount, currency: walletRow.currency, ...this.fillHandleFor(walletRow) }).prompt,
            };
          }
        } catch {
          // the not_granted line below is the refusal
        }
      }
      return { ok: false, code: "not_granted", message: "A payment on this page needs the person's approval first. Call request_purchase. Nothing was filled, and you never receive the card number." };
    }
    const value = paymentField(item, request.field);
    if (!value) return { ok: false, code: "no_value", message: `"${item.name}" has no ${request.field} saved. Nothing was filled.` };
    {
      const used = purchase.id;
      try {
        this.mutate(principalId, (_items, purchases) => {
          const row = purchases[used];
          if (!row) return;
          if (row.cardFilledAt === undefined) {
            row.cardFilledAt = now;
            row.formKey = formKey;
          }
          row.filledFields = [...(row.filledFields ?? []), request.field].slice(-20);
        });
      } catch (error) {
        return { ok: false, code: "unavailable", message: error instanceof Error ? error.message : "The credential vault is unavailable." };
      }
    }
    const stamp = this.now();
    try {
      this.mutate(principalId, (items) => {
        const current = items[item.id];
        if (current) {
          current.lastUsedAt = stamp;
          current.lastUsedBy = request.botId;
        }
      });
    } catch {
      // the fill still happens
    }
    return { ok: true, value, item: listingOf(item, stamp), field: request.field };
  }

  /** The one-time card handle of an approved wallet purchase, when this
   * install can ask the wallet. */
  private fillHandleFor(row: StoredPurchase): { fillHandle?: string } {
    return this.walletIssuer && row.wallet ? { fillHandle: walletCardHandle(row.id) } : {};
  }

  /** 2026-10-29: a card field of an approved Shop Pay or Link purchase. The
   * wallet is asked once per purchase, at the first card field, on the
   * purchase's own page; the card stays in memory for that purchase and
   * goes once into each card field of that one form, like a saved card. */
  private async resolveWalletCard(
    principalId: string,
    purchaseId: string,
    request: { field: VaultFillField; botId: string; threadId: string; pageUrl: string; form?: string },
  ): Promise<FillResolution> {
    if (!["cardNumber", "cardExpiry", "cardCvc", "cardholder"].includes(request.field)) {
      return { ok: false, code: "no_value", message: "A one-time card fills cardNumber, cardExpiry, cardCvc and cardholder only. Nothing was filled." };
    }
    const domain = domainOfPage(request.pageUrl);
    const now = this.now();
    const formKey = paymentFormKey(request.pageUrl, request.form);
    let row: StoredPurchase | undefined;
    try {
      row = this.load(principalId).purchases?.[purchaseId];
    } catch (error) {
      return { ok: false, code: "unavailable", message: error instanceof Error ? error.message : "The credential vault is unavailable." };
    }
    if (!row?.wallet || !purchaseCovers(row, request.botId, request.threadId, domain ?? "", now)
      || (row.cardFilledAt !== undefined && (row.cardFilledAt + PURCHASE_FORM_MS <= now || row.formKey !== formKey || (row.filledFields ?? []).includes(request.field)))) {
      return { ok: false, code: "not_granted", message: "No approved purchase covers this page for that one-time card. A payment needs request_purchase first. Nothing was filled." };
    }
    const wallet = row.wallet;
    const tell = (code: string, line: string): FillResolution => ({ ok: false, code: "unavailable", message: redactCardNumbers(`Sagax purchase update (${code}): ${line} Nothing was filled or charged. Do not type a card number.`) });
    if (!this.walletIssuer) return { ok: false, code: "unavailable", message: requestSingleUseToken({ wallet, chosen: true, approval: "once", merchant: row.merchant, amount: row.amount, currency: row.currency }).prompt };
    if (!this.issued.has(purchaseId)) {
      const result: { outcome?: Awaited<ReturnType<WalletIssuer["issue"]>> } = {};
      const pending = this.issuing.get(purchaseId);
      if (pending) await pending;
      if (!this.issued.has(purchaseId)) {
        const work = this.walletIssuer.issue(wallet, principalId, {
          purchaseId, merchant: row.merchant, domain: row.domain, amount: row.amount, currency: row.currency,
          ...(row.items ? { items: row.items } : {}),
        }).then((answer) => {
          result.outcome = answer;
          if (answer.ok) {
            this.issued.set(purchaseId, answer.card);
            // the card serves this purchase's one form only: gone after that
            setTimeout(() => this.issued.delete(purchaseId), PURCHASE_FORM_MS * 3).unref?.();
          }
        }, () => { result.outcome = { ok: false, code: "failed", detail: "the wallet command failed" }; });
        this.issuing.set(purchaseId, work);
        try { await work; } finally { this.issuing.delete(purchaseId); }
        const outcome = result.outcome;
        if (outcome && !outcome.ok) {
          const name = walletName(wallet);
          if (outcome.code === "provider_unconfigured") return { ok: false, code: "unavailable", message: requestSingleUseToken({ wallet, chosen: true, approval: "once", merchant: row.merchant, amount: row.amount, currency: row.currency }).prompt };
          if (outcome.code === "not_signed_in") return tell("not_signed_in", `${name} is not signed in on this computer. Tell the person to sign in to their ${name} account (its own command line tool), then call fill_credential again with the same handle.`);
          if (outcome.code === "waiting") return tell("waiting", `${name} asked the person to approve this card on their phone or in the ${name} app. Tell them, wait, then call fill_credential again with the same handle.`);
          if (outcome.code === "declined") return tell("declined", `${name} did not approve a one-time card for this purchase. Tell the person; do not try another card unless they ask.`);
          return tell("failed", `${name} did not return a one-time card. Tell the person; you may call fill_credential again once.`);
        }
      }
    }
    const card = this.issued.get(purchaseId);
    if (!card) return tell("failed", `${walletName(wallet)} did not return a one-time card.`);
    const value = request.field === "cardNumber" ? card.pan
      : request.field === "cardCvc" ? card.cvc
        : request.field === "cardExpiry" ? cardExpiryText({ expMonth: card.expMonth, expYear: card.expYear } as StoredCard)
          : card.holder ?? "";
    if (!value) return { ok: false, code: "no_value", message: `${walletName(wallet)}'s one-time card has no ${request.field}. Nothing was filled.` };
    try {
      this.mutate(principalId, (_items, purchases) => {
        const current = purchases[purchaseId];
        if (!current) return;
        if (current.cardFilledAt === undefined) {
          current.cardFilledAt = now;
          current.formKey = formKey;
        }
        current.filledFields = [...(current.filledFields ?? []), request.field].slice(-20);
      });
    } catch (error) {
      return { ok: false, code: "unavailable", message: error instanceof Error ? error.message : "The credential vault is unavailable." };
    }
    const name = walletName(wallet);
    return {
      ok: true,
      value,
      item: { id: `w${purchaseId.slice(4)}`, kind: "card", name: `${name} one-time card`, domains: [row.domain], hasPassword: false, hasTotp: false, hasApiKey: false, hasNotes: false, source: "local", grants: [], createdAt: row.createdAt, updatedAt: now },
      field: request.field,
    };
  }

  /** Evict a vault's decrypted copy from memory (a deleted bot); the file is the folder's. */
  forget(principalId: string): void {
    this.cache.delete(principalId);
  }

  /** Forget a person's whole vault (their account is deleted). */
  drop(principalId: string): void {
    rmSync(this.file(principalId), { force: true });
    this.cache.delete(principalId);
  }
}

function applyInput(item: StoredVaultItem, input: VaultItemInput, creating: boolean, preserveKeyWhitespace = false): void {
  if (input.name !== undefined || creating) {
    const name = text(input.name ?? "", "name", 120).trim();
    if (!name) throw new CredentialVaultError("A name is required", "invalid_name");
    item.name = name;
  }
  if (input.domains !== undefined) item.domains = domainsFrom(input.domains);
  const loginLike = item.kind === "login" || item.kind === "apiKey" || item.kind === "note";
  if (loginLike && input.username !== undefined) {
    const username = text(input.username, "username", 512).trim();
    if (username) item.username = username;
    else delete item.username;
  }
  if (loginLike && input.password !== undefined) {
    const password = text(input.password, "password", 4_096);
    if (password) item.password = password;
    else delete item.password;
  }
  if (loginLike && input.totpSeed !== undefined) {
    const seed = text(input.totpSeed, "one-time code seed", 1_024).trim();
    if (seed && !parseTotpSeed(seed)) throw new CredentialVaultError("The one-time code seed must be a base32 secret or an otpauth:// link", "invalid_totp");
    if (seed) item.totpSeed = seed;
    else delete item.totpSeed;
  }
  if (item.kind === "login" && input.mailFrom !== undefined) {
    const sender = parseMailSender(input.mailFrom);
    if (sender && typeof sender === "object") throw new CredentialVaultError(sender.error, "invalid_mail");
    if (sender) item.mailFrom = sender;
    else delete item.mailFrom;
  }
  if (loginLike && input.apiKey !== undefined) {
    const raw = text(input.apiKey, "API key", 16_384);
    const apiKey = preserveKeyWhitespace ? raw : raw.trim();
    if (apiKey) item.apiKey = apiKey;
    else delete item.apiKey;
  }
  if (item.kind === "apiKey" && input.injection !== undefined) {
    if (input.injection === null || input.injection === "") delete item.injection;
    else {
      const injection = parseVaultInjection(input.injection);
      if (typeof injection === "string") throw new CredentialVaultError(injection, "invalid_injection");
      item.injection = injection;
    }
  }
  if (item.kind === "apiKey" && input.commandVariable !== undefined) {
    const name = parseCommandVariable(input.commandVariable);
    if (name && typeof name === "object") throw new CredentialVaultError(name.error, "invalid_variable");
    if (name) item.commandVariable = name;
    else delete item.commandVariable;
  }
  if (input.notes !== undefined) {
    const notes = text(input.notes, "notes", 16_384);
    if (notes.trim()) item.notes = notes;
    else delete item.notes;
  }
  if (item.kind === "card") {
    const card = mergeCard(item.card, input.card, creating || !item.card);
    if (typeof card === "string") throw new CredentialVaultError(card, "invalid_card");
    item.card = card;
  }
  if (item.kind === "address" && (creating || input.address !== undefined)) {
    const address = parseAddress(input.address);
    if (typeof address === "string") throw new CredentialVaultError(address, "invalid_address");
    item.address = address;
  }
  if (item.kind === "contact" && (creating || input.contact !== undefined)) {
    const contact = parseContact(input.contact);
    if (typeof contact === "string") throw new CredentialVaultError(contact, "invalid_contact");
    item.contact = contact;
  }
  if (item.kind === "login" && !item.domains.length) {
    throw new CredentialVaultError("A login needs at least one site it may be filled on", "invalid_domains");
  }
  if (item.kind === "apiKey" && item.injection && !item.domains.length) {
    throw new CredentialVaultError("An API key Sagax sends needs at least one site it is sent to", "invalid_domains");
  }
}

function visibleText(value: string): string {
  let text = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 32 && code !== 127) text += char;
  }
  return text.trim();
}

function purchaseCovers(row: StoredPurchase, botId: string, threadId: string, domain: string, now: number): boolean {
  if (row.botId !== botId || row.domain !== domain) return false;
  if (row.status !== "once") return false;
  return row.threadId === threadId && (row.expiresAt ?? 0) > now;
}

/** How long the rest of a payment form may be filled after its card number. */
const PURCHASE_FORM_MS = 10 * 60_000;

function newPurchaseId(purchases: Record<string, StoredPurchase>): string {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = `pay_${randomBytes(8).toString("hex")}`;
    if (!purchases[id]) return id;
  }
  throw new CredentialVaultError("The purchase could not be saved.", "vault_unavailable", 503);
}

function paymentField(item: StoredVaultItem, field: PaymentFillField): string | null {
  const card: StoredCard | undefined = item.card;
  const address: StoredAddress | undefined = item.address;
  const contact: StoredContact | undefined = item.contact;
  if (field === "cardNumber") return card?.pan ?? null;
  if (field === "cardExpiry") return card ? cardExpiryText(card) : null;
  if (field === "cardCvc") return card?.cvv ?? null;
  if (field === "cardholder") return card?.holder ?? null;
  if (field === "addressRecipient") return address?.recipient ?? null;
  if (field === "addressLine1") return address?.line1 ?? null;
  if (field === "addressLine2") return address?.line2 ?? null;
  if (field === "addressCity") return address?.city ?? null;
  if (field === "addressRegion") return address?.region ?? null;
  if (field === "addressPostal") return address?.postal ?? null;
  if (field === "addressCountry") return address?.country ?? null;
  if (field === "addressPhone") return address?.phone ?? null;
  if (field === "contactName") return contact?.fullName ?? null;
  if (field === "contactEmail") return contact?.email ?? null;
  if (field === "contactPhone") return contact?.phone ?? null;
  return contact?.company ?? null;
}
