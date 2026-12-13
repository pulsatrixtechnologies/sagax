// One person's account, whether it is sealed here (solo) or in Perspicax.
// A remote import never replaces an account the person already maintains.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { ProviderAccountsView, PersonalProviderServer } from "../../shared/provider-accounts.ts";
import { writeFileAtomic } from "../atomic.ts";
import { isKeyProvider, isSubjectRefusal, type PerspicaxDirectory, type KeyProvider, type ProviderKeyResult } from "../perspicax/perspicax-link.ts";
import { ProviderKeysStore, type ProviderKeyScope } from "./provider-keys.ts";

const INSTANCE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const reserved = new Set(["authorization", "proxy-authorization", "cookie", "host", "connection", "content-length",
  "content-type", "transfer-encoding", "upgrade", "expect", "trailer", "te", "keep-alive", "set-cookie",
  "origin", "referer", "accept-encoding", "anthropic-version"]);
function parseHeaders(input: unknown): Record<string, string> | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const headers: Record<string, string> = Object.create(null);
  for (const [raw, value] of Object.entries(input)) {
    const name = raw.toLowerCase();
    if (!/^[a-z0-9!#$%&'*+.^_`|~-]+$/.test(name) || reserved.has(name) || Object.hasOwn(headers, name)
      || typeof value !== "string" || !/^[ -~]+$/.test(value) || !value.trim()) return null;
    headers[name] = value.trim();
  }
  return headers;
}

const serverSchema = z.object({
  instanceId: z.string().regex(INSTANCE),
  name: z.string().trim().min(1).max(120),
  url: z.string().url().refine((value) => {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.hash;
  }),
  local: z.boolean().optional(),
  protocol: z.enum(["openai", "anthropic"]),
  // Control bytes cannot be part of a model identifier sent in a request.
  // eslint-disable-next-line no-control-regex
  models: z.array(z.object({ id: z.string().trim().min(1).refine((value) => !/[\x00-\x1f\x7f]/.test(value)), label: z.string().trim() })),
});
const keyRowSchema = z.object({ provider: z.string().refine(isKeyProvider), last4: z.string().nullable() });
const listSchema = z.object({ keys: z.array(z.unknown()), servers: z.array(z.unknown()) });
export type ProviderAccountOwner = { principalId: string; sub: string };
/** The step of a provider-accounts call that failed, for the server's log. */
export type ProviderAccountsStep = "import" | "list" | "save-key" | "save-server" | "read-servers";
export class ProviderAccountsError extends Error {
  readonly status: number;
  readonly code?: string;
  /** #3519: what failed, for the log line (never a key, a token or a person). */
  step?: ProviderAccountsStep;
  /** The kind of provider the step was about, when it was about one. */
  provider?: string;
  /** What the organization server answered: its HTTP status, or why there was none. */
  upstream?: string;
  constructor(status = 503, message = "Your provider accounts could not be saved. Try again.", code?: string) { super(message); this.status = status; this.code = code; }
}

/** #3519: one log line for a failed provider-accounts call: the step, the
 * kind of provider and the organization server's answer. Never a key, a
 * token or who it was for. */
export function providerAccountsFailureLine(error: unknown): string {
  if (!(error instanceof ProviderAccountsError)) return `provider accounts: ${error instanceof Error ? error.name : "unknown"} failure`;
  const parts = [
    error.provider ? `provider ${error.provider.startsWith("compat:") ? "compat" : error.provider}` : null,
    error.upstream ? `organization server: ${error.upstream}` : null,
    error.code ?? null,
  ].filter(Boolean);
  return `provider accounts: the ${error.step ?? "unknown"} step failed${parts.length ? ` (${parts.join(", ")})` : ""}`;
}

/** #3519: the directory sync runs for every person at each poll. A person
 * whose sync keeps failing the same way is logged once, again when the
 * failure changes, and forgotten when it works. */
export function createProviderAccountsFailureLog(log: (line: string) => void) {
  const last = new Map<string, string>();
  return {
    failed(key: string, error: unknown): void {
      const line = providerAccountsFailureLine(error);
      if (last.get(key) === line) return;
      last.set(key, line);
      log(line);
    },
    worked(key: string): void { last.delete(key); },
    /** #3519: one background sync of a person (a directory poll, a list of
     * the instances). No sign-in token at hand for the person (no session
     * yet, or an expired one) means nothing to sync yet, not a failure. */
    async run(key: string, work: () => Promise<void>): Promise<void> {
      try { await work(); }
      catch (error) {
        if (nothingToSyncYet(error)) return;
        this.failed(key, error);
        return;
      }
      last.delete(key);
    },
  };
}

/** #3519: the organization server answered 403 `subject`: it has no sign-in
 * token of the person to act with (none since this server started, or the
 * session expired). The next sign-in brings one; there is nothing to sync. */
export function nothingToSyncYet(error: unknown): boolean {
  return error instanceof ProviderAccountsError && error.status === 403 && error.code === "subject";
}

function failure(step: ProviderAccountsStep, error: ProviderAccountsError, details: { provider?: string; upstream?: string } = {}): ProviderAccountsError {
  error.step ??= step;
  if (details.provider && error.provider === undefined) error.provider = details.provider;
  if (details.upstream && error.upstream === undefined) error.upstream = details.upstream;
  return error;
}

interface ProviderAccountsOptions {
  dataDir: string;
  directory?: Pick<PerspicaxDirectory, "linkPostJson" | "invalidate" | "rememberProviderKeys" | "resolveProviderKey">;
  store?: ProviderKeysStore;
  soloKeys?(): Record<string, string>;
  /** True when this provider uses the installation's existing config. */
  saveSoloKey?(provider: string, value: string | null): boolean;
}

export class ProviderAccounts {
  private pending = new Map<string, Promise<unknown>>();
  /** Person and kind of provider whose import the organization server refused. */
  private readonly refusedImports = new Set<string>();
  private readonly options: ProviderAccountsOptions;
  constructor(options: ProviderAccountsOptions) { this.options = options; }

  private get store(): ProviderKeysStore { return this.options.store ?? new ProviderKeysStore(this.options.dataDir); }
  private scope(owner?: ProviderAccountOwner): ProviderKeyScope { return owner ? { principalId: owner.principalId } : {}; }

  private async serial<T>(owner: ProviderAccountOwner | undefined, work: () => Promise<T>): Promise<T> {
    const id = owner?.principalId ?? "solo";
    const before = this.pending.get(id) ?? Promise.resolve();
    const next = before.catch(() => {}).then(work);
    this.pending.set(id, next);
    try { return await next; }
    finally { if (this.pending.get(id) === next) this.pending.delete(id); }
  }

  private async post(owner: ProviderAccountOwner, step: ProviderAccountsStep, route: string, value: { provider?: string; [field: string]: unknown }): Promise<unknown> {
    const directory = this.options.directory;
    const provider = typeof value.provider === "string" ? value.provider : undefined;
    if (!directory) throw failure(step, new ProviderAccountsError(), { ...(provider ? { provider } : {}), upstream: "not linked" });
    const result = await directory.linkPostJson(`/api/v1/pulsabot/${route}`, { sub: owner.sub, ...value }, { subject: owner.sub, timeoutMs: 10_000, maxBytes: 1024 * 1024 });
    if (!result.ok) {
      const upstream = result.status !== undefined ? `HTTP ${result.status}` : result.error;
      if (result.status === 404 || result.status === 405) throw failure(step, new ProviderAccountsError(409,
        "Your organization server needs an update to manage provider accounts.", "provider_accounts_update_required"), { ...(provider ? { provider } : {}), upstream });
      if (isSubjectRefusal(result)) throw failure(step, new ProviderAccountsError(403, undefined, "subject"), { ...(provider ? { provider } : {}), upstream });
      throw failure(step, new ProviderAccountsError(result.status === 400 ? 400 : result.status === 403 ? 403 : 503), { ...(provider ? { provider } : {}), upstream });
    }
    return result.body;
  }

  private async migrate(owner: ProviderAccountOwner): Promise<void> {
    const scope = this.scope(owner);
    // Read all files before the first import. A corrupt file leaves every
    // source intact, and retrying a partial import is harmless.
    let keys: Record<string, string>;
    try { keys = { ...this.store.legacy(scope), ...this.store.keys(scope) }; }
    catch { throw failure("import", new ProviderAccountsError(), { upstream: "local key file unreadable" }); }
    // #3519: a key of a kind this server does not know, or one the
    // organization server refuses as unknown (HTTP 400: it may not know a
    // kind this server does), stays here instead of failing every later
    // call; the others are imported and their sources retired.
    const kept: Record<string, string> = {};
    const imported: string[] = [];
    for (const [provider, key] of Object.entries(keys)) {
      if (!isKeyProvider(provider) || this.refusedImports.has(`${owner.principalId}\0${provider}`)) { kept[provider] = key; continue; }
      let ack: unknown;
      try { ack = await this.post(owner, "import", "provider-keys/save", { provider, value: key, import: true }); }
      catch (error) {
        if (!(error instanceof ProviderAccountsError) || error.status !== 400) throw error;
        // Asked again after this server restarts, when the organization
        // server may have learned the kind.
        this.refusedImports.add(`${owner.principalId}\0${provider}`);
        kept[provider] = key;
        continue;
      }
      if (!ack || typeof ack !== "object" || (ack as Record<string, unknown>).provider !== provider || (ack as Record<string, unknown>).configured !== true) {
        throw failure("import", new ProviderAccountsError(), { provider, upstream: "unexpected answer" });
      }
      this.options.directory?.invalidate(owner.sub, provider);
      imported.push(provider);
    }
    if (!Object.keys(kept).length) { this.store.retireImported(scope); return; }
    // A kept key may only be in a legacy file: it moves to the current file
    // before the legacy files go.
    const current = this.store.keys(scope);
    const patch: Record<string, string | null> = Object.fromEntries(imported.map((provider) => [provider, null]));
    for (const [provider, key] of Object.entries(kept)) if (current[provider] !== key) patch[provider] = key;
    if (Object.keys(patch).length) this.store.patch(scope, patch);
    this.store.retireLegacy(scope);
  }

  private localServers(): PersonalProviderServer[] {
    const path = join(this.options.dataDir, "provider-servers.json");
    try {
      if (lstatSync(path).isSymbolicLink()) throw new ProviderAccountsError();
      return z.array(serverSchema).parse(JSON.parse(readFileSync(path, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw failure("read-servers", new ProviderAccountsError(), { upstream: "local file unreadable" });
    }
  }

  headers(owner: ProviderAccountOwner | undefined, server: PersonalProviderServer): Record<string, string> {
    return this.store.requestHeaders(this.scope(owner), server.instanceId, server.url);
  }

  private withHeaderNames(owner: ProviderAccountOwner | undefined, server: PersonalProviderServer): PersonalProviderServer {
    const headerNames = Object.keys(this.headers(owner, server));
    return headerNames.length ? { ...server, headerNames } : server;
  }

  private async listInner(owner?: ProviderAccountOwner): Promise<ProviderAccountsView> {
    if (!owner) return {
      keys: Object.entries({ ...this.store.keys(), ...this.options.soloKeys?.() }).map(([provider, key]) => ({ provider, last4: key.length >= 12 ? key.slice(-4) : null })),
      servers: this.localServers().map((server) => this.withHeaderNames(owner, server)),
    };
    const result = listSchema.safeParse(await this.post(owner, "list", "provider-keys/list", {}));
    if (!result.success) throw failure("list", new ProviderAccountsError(), { upstream: "unexpected answer" });
    // #3519: the organization server may know a kind of provider or a server
    // shape this one does not (the directory already reads past them): those
    // rows are left out, never the whole list refused at every poll.
    const view: ProviderAccountsView = {
      keys: result.data.keys.flatMap((row) => {
        const key = keyRowSchema.safeParse(row);
        return key.success ? [key.data] : [];
      }),
      servers: result.data.servers.flatMap((row) => {
        const server = serverSchema.safeParse(row);
        return server.success ? [this.withHeaderNames(owner, server.data)] : [];
      }),
    };
    this.options.directory?.rememberProviderKeys(owner.sub, view.keys.map((key) => key.provider));
    return view;
  }

  list(owner?: ProviderAccountOwner): Promise<ProviderAccountsView> {
    return this.serial(owner, async () => { if (owner) await this.migrate(owner); return this.listInner(owner); });
  }

  setKey(owner: ProviderAccountOwner | undefined, provider: string, value: string | null): Promise<ProviderAccountsView> {
    if (!isKeyProvider(provider)) return Promise.reject(new ProviderAccountsError(400, "Unknown provider."));
    // Reject control bytes explicitly, including bytes outside JS whitespace.
    // eslint-disable-next-line no-control-regex
    if (value !== null && (value.length < 8 || value.length > 512 || /[\s\x00-\x1f\x7f]/.test(value))) return Promise.reject(new ProviderAccountsError(400, "Enter the key as a single line, between 8 and 512 characters."));
    return this.serial(owner, async () => {
      if (owner) {
        await this.migrate(owner);
        const ack = await this.post(owner, "save-key", "provider-keys/save", { provider, value });
        if (!ack || typeof ack !== "object" || (ack as Record<string, unknown>).provider !== provider || (ack as Record<string, unknown>).configured !== (value !== null)) {
          throw failure("save-key", new ProviderAccountsError(), { provider, upstream: "unexpected answer" });
        }
        this.options.directory?.invalidate(owner.sub, provider);
      } else {
        const current = this.store.keys();
        const saved = this.options.saveSoloKey?.(provider, value);
        if (!saved || Object.hasOwn(current, provider)) this.store.set({}, provider, saved ? null : value);
      }
      return this.listInner(owner);
    });
  }

  setServer(owner: ProviderAccountOwner | undefined, instanceId: string, value: (PersonalProviderServer & { headers?: unknown }) | null): Promise<ProviderAccountsView> {
    if (!INSTANCE.test(instanceId)) return Promise.reject(new ProviderAccountsError(400, "Invalid server identifier."));
    const parsed = value === null ? null : serverSchema.safeParse(value);
    if (parsed && (!parsed.success || parsed.data.instanceId !== instanceId)) return Promise.reject(new ProviderAccountsError(400, "Check the server name, URL and models."));
    const server = parsed?.success ? parsed.data : null;
    const headers = value?.headers === undefined ? undefined : parseHeaders(value.headers);
    if (headers === null) return Promise.reject(new ProviderAccountsError(400, "Invalid or reserved request header."));
    return this.serial(owner, async () => {
      if (owner) {
        await this.migrate(owner);
        await this.post(owner, "save-server", "provider-servers/save", { instanceId, server });
        if (server === null) this.options.directory?.invalidate(owner.sub, `compat:${instanceId}`);
      } else {
        const servers = this.localServers().filter((entry) => entry.instanceId !== instanceId);
        if (server) servers.push(server);
        writeFileAtomic(join(this.options.dataDir, "provider-servers.json"), JSON.stringify(servers), { mode: 0o600 });
        if (!server) this.store.set({}, `compat:${instanceId}`, null);
      }
      this.store.saveRequestHeaders(this.scope(owner), instanceId, server?.url ?? "", server ? headers ?? this.headers(owner, server) : {});
      return this.listInner(owner);
    });
  }

  async key(owner: ProviderAccountOwner | undefined, provider: string): Promise<string | undefined> {
    if (!isKeyProvider(provider)) return undefined;
    if (!owner) return this.options.soloKeys?.()[provider] ?? this.store.keys()[provider];
    const result = await this.resolve(owner, provider);
    return result?.ok ? result.key : undefined;
  }

  async resolve(owner: ProviderAccountOwner, provider: KeyProvider): Promise<ProviderKeyResult> {
    try { await this.serial(owner, () => this.migrate(owner)); }
    catch (error) {
      if (!(error instanceof ProviderAccountsError) || error.code !== "provider_accounts_update_required") return { ok: false, error: "unreachable" };
      // An older organization host can still resolve its existing provider
      // keys. Keep a pending local import usable until that host is updated;
      // a disabled person or missing link never falls back to a local key.
      const remote = await this.options.directory?.resolveProviderKey(owner.sub, provider);
      if (remote?.ok || remote?.error === "user_inactive" || remote?.error === "link") return remote;
      const key = this.store.keys(this.scope(owner))[provider] ?? this.store.legacy(this.scope(owner))[provider];
      if (key) return { ok: true, key, fingerprint: createHash("sha256").update(key).digest("hex") };
      return remote ?? { ok: false, error: "link" };
    }
    return this.options.directory?.resolveProviderKey(owner.sub, provider) ?? { ok: false, error: "link" };
  }
}
