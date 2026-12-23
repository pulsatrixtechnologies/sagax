// #8623: which vault items a save of an MCP server created, per vault owner.
//
// Kept in a sealed file beside the vault file (mcp-key-index.enc) and never
// inside the vault document: that document is parsed whole against a strict
// schema, so a field an earlier version does not know would make that version
// refuse the entire vault. An earlier version ignores this file. It holds
// item ids and a scope, never a value. Same key as the vault (the caller
// derives it), with additional data that names the owner, so a file copied
// into another folder does not open.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import { writeFileAtomic } from "../atomic.ts";

export const MCP_KEY_INDEX_FILE = "mcp-key-index.enc";
const AAD_PREFIX = "sagax mcp-key-index v1";
/** Whose configuration holds the pointer: the installation's shared list, or a person's own servers. */
export type McpKeyScope = "shared" | "personal";

const indexSchema = z.object({
  version: z.literal(1),
  keys: z.record(z.string().regex(/^[0-9a-f]{24}$/u), z.enum(["shared", "personal"])),
}).strict();
type Index = z.infer<typeof indexSchema>;

/** Thrown for a file that is there and cannot be opened. A read never
 * replaces it; only mark does, when a save must go on. It carries no
 * message: nothing of the file or of a key is in it. */
export class McpKeyIndexUnreadable extends Error {}

export class McpKeyIndex {
  private readonly cache = new Map<string, Index>();
  private readonly dirOf: (principalId: string) => string;
  private readonly key: () => Buffer;

  /** `dirOf`: the folder of that owner's vault file. `key`: the vault's derived key; it throws when there is none. */
  constructor(dirOf: (principalId: string) => string, key: () => Buffer) {
    this.dirOf = dirOf;
    this.key = key;
  }

  private load(principalId: string): Index {
    const cached = this.cache.get(principalId);
    if (cached) return cached;
    const key = this.key();
    let raw: string;
    try {
      raw = readFileSync(join(this.dirOf(principalId), MCP_KEY_INDEX_FILE), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new McpKeyIndexUnreadable();
      const empty: Index = { version: 1, keys: {} };
      this.cache.set(principalId, empty);
      return empty;
    }
    try {
      const envelope = JSON.parse(raw) as { v?: unknown; iv?: unknown; tag?: unknown; data?: unknown };
      if (envelope.v !== 1 || typeof envelope.iv !== "string" || typeof envelope.tag !== "string" || typeof envelope.data !== "string") throw new Error("format");
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.iv, "base64"));
      decipher.setAAD(Buffer.from(`${AAD_PREFIX}\0${principalId}`));
      decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
      const plain = Buffer.concat([decipher.update(Buffer.from(envelope.data, "base64")), decipher.final()]).toString("utf8");
      const index = indexSchema.parse(JSON.parse(plain));
      this.cache.set(principalId, index);
      return index;
    } catch {
      throw new McpKeyIndexUnreadable();
    }
  }

  private write(principalId: string, change: (keys: Record<string, McpKeyScope>) => void, from?: Index): void {
    const keys = { ...(from ?? this.load(principalId)).keys };
    change(keys);
    const index: Index = { version: 1, keys };
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key(), iv);
    cipher.setAAD(Buffer.from(`${AAD_PREFIX}\0${principalId}`));
    const data = Buffer.concat([cipher.update(JSON.stringify(index), "utf8"), cipher.final()]);
    const envelope = { v: 1, iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") };
    const dir = this.dirOf(principalId);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileAtomic(join(dir, MCP_KEY_INDEX_FILE), `${JSON.stringify(envelope)}\n`, { mode: 0o600 });
    this.cache.set(principalId, index);
  }

  has(principalId: string, itemId: string): boolean {
    return Object.hasOwn(this.load(principalId).keys, itemId);
  }

  /** The ids of the items that saves of MCP servers of `scope` created in this owner's vault. */
  ids(principalId: string, scope: McpKeyScope): string[] {
    return Object.entries(this.load(principalId).keys).filter(([, kept]) => kept === scope).map(([id]) => id);
  }

  /** A file that is there and cannot be opened does not stop the save that
   * needs this mark: once `vaultOpens` returns (it throws when the vault
   * itself does not open with this key, so a wrong key replaces nothing), a
   * new list that holds this one mark takes the file's place. The marks of
   * the old file are gone with it; their items are untouched in the vault
   * and are then never removed as a server save's own. */
  mark(principalId: string, itemId: string, scope: McpKeyScope, vaultOpens?: () => void): void {
    const set = (keys: Record<string, McpKeyScope>) => { keys[itemId] = scope; };
    try {
      this.write(principalId, set);
    } catch (error) {
      if (!vaultOpens || !(error instanceof McpKeyIndexUnreadable)) throw error;
      vaultOpens();
      this.write(principalId, set, { version: 1, keys: {} });
    }
  }

  /** Never throws: the mark of an item that does not exist names nothing. */
  unmark(principalId: string, itemId: string): void {
    try {
      if (this.has(principalId, itemId)) this.write(principalId, (keys) => { delete keys[itemId]; });
    } catch {
      // it goes at the next removal
    }
  }
}
