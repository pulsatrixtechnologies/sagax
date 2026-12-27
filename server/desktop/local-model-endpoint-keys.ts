// Per-endpoint API keys for addresses a solo server probes itself.
// Sealed with the vault key, one file, one person at a time. A read for
// the settings page returns which endpoints have a key, never the secret.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import { resolveVaultKey } from "../mcp/mcp-oauth.ts";
import type { VaultKeySource } from "../vault/vault-key-source.ts";

export const LOCAL_MODEL_ENDPOINT_KEYS_FILE = "local-model-endpoint-keys.enc";
const AAD = Buffer.from("sagax local-model-endpoint-keys v1");

interface FileBody {
  version: 1;
  people: Record<string, Record<string, string>>;
}

const empty = (): FileBody => ({ version: 1, people: {} });

export class LocalModelEndpointKeys {
  private readonly file: string;
  private readonly source: () => VaultKeySource;
  private unreadable = false;
  private cache: FileBody | null = null;

  constructor(dataDir: string, source?: () => VaultKeySource) {
    this.file = join(dataDir, LOCAL_MODEL_ENDPOINT_KEYS_FILE);
    this.source = source ?? (() => resolveVaultKey(dataDir));
  }

  /** This person's key for one endpoint, or none. Never another person's. */
  get(person: string, endpointId: string): string | undefined {
    const value = this.read().people[person.trim().toLowerCase()]?.[endpointId];
    return typeof value === "string" && value.length > 0 ? value : undefined;
  }

  /** Endpoint ids that have a key for this person. Not the secrets. */
  ids(person: string): string[] {
    const row = this.read().people[person.trim().toLowerCase()];
    if (!row) return [];
    return Object.keys(row).filter((id) => typeof row[id] === "string" && row[id]!.length > 0);
  }

  /** Account deletion: every key of this person. */
  forgetPerson(person: string): void {
    const ids = this.ids(person);
    if (ids.length) this.apply(person, ids.map((id) => [id, null] as const));
  }

  /** Apply this person's changes in one write. null deletes. */
  apply(person: string, changes: ReadonlyArray<readonly [string, string | null]>): () => void {
    const key = person.trim().toLowerCase();
    const body = this.read();
    if (this.unreadable) throw new Error("Cannot replace unreadable endpoint keys");
    const next = { ...body.people[key] };
    for (const [id, value] of changes) {
      if (value === null) delete next[id];
      else next[id] = value;
    }
    const people = { ...body.people };
    if (Object.keys(next).length) people[key] = next;
    else delete people[key];
    this.write({ version: 1, people });
    return () => this.write(body);
  }

  private vaultKey(): Buffer {
    const source = this.source();
    if (source.kind !== "key" || source.key.length !== 32) throw new Error("vault key unavailable");
    return source.key;
  }

  private read(): FileBody {
    if (this.cache) return this.cache;
    this.unreadable = true;
    try {
      if (lstatSync(this.file).isSymbolicLink()) return empty();
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as { v?: unknown; iv?: unknown; tag?: unknown; data?: unknown };
      if (raw.v !== 1 || typeof raw.iv !== "string" || typeof raw.tag !== "string" || typeof raw.data !== "string") return empty();
      const decipher = createDecipheriv("aes-256-gcm", this.vaultKey(), Buffer.from(raw.iv, "base64"));
      decipher.setAAD(AAD);
      decipher.setAuthTag(Buffer.from(raw.tag, "base64"));
      const parsed = JSON.parse(Buffer.concat([decipher.update(Buffer.from(raw.data, "base64")), decipher.final()]).toString("utf8")) as FileBody;
      if (parsed.version !== 1 || !parsed.people || typeof parsed.people !== "object") return empty();
      this.unreadable = false;
      this.cache = parsed;
      return parsed;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") this.unreadable = false;
      return empty();
    }
  }

  private write(body: FileBody): void {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.vaultKey(), iv);
    cipher.setAAD(AAD);
    const data = Buffer.concat([cipher.update(JSON.stringify(body), "utf8"), cipher.final()]);
    try {
      if (lstatSync(this.file).isSymbolicLink()) throw new Error("vault key unavailable");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("vault key unavailable");
    }
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileAtomic(this.file, JSON.stringify({
      v: 1,
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      data: data.toString("base64"),
    }), { mode: 0o600 });
    this.cache = body;
  }
}
