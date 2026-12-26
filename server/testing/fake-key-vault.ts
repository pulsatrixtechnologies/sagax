// A key service outside the server's process, speaking what
// server/encryption/content-key-azure.ts asks (a sign-in, wrapKey, unwrapKey)
// over https, for tests of a remote key-encryption key. A test makes it slow,
// makes it refuse the keys it names, kills it and starts it again: what it
// wrapped before still opens after (its secret and its record are in `dir`).
//
// Run as a program it is the service (`node fake-key-vault.ts <dir> <port>`);
// imported, it starts that program and drives it.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:https";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { waitForExit } from "./cleanup.ts";
import { freePortBlock } from "./ports.ts";

export interface KeyVaultSettings {
  /** Every wrap and unwrap waits this long before it answers. */
  delayMs?: number;
  /** The keys it refuses to open: "all", or the keys by the order it wrapped them (0: the first one). */
  refuse?: "all" | readonly number[];
  /** It wraps no new key (503): a key the server asks for stays "being made". */
  refuseWraps?: boolean;
}

export interface FakeKeyVault {
  /** What the server under test needs in its environment. */
  env: Record<string, string>;
  set(settings: KeyVaultSettings): Promise<void>;
  /** How many keys it wrapped so far, and how many unwraps it answered and refused. */
  stats(): Promise<{ wrapped: number; opened: number; refused: number }>;
  /** A wrapped key opened for the test itself (as `content_keys.wrapped` holds it). */
  unwrap(wrapped: Uint8Array): Promise<Buffer>;
  /** The service dies (SIGKILL): nothing answers until start(). */
  kill(): Promise<void>;
  start(): Promise<void>;
}

const CONTROL = "/control";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The service itself. */
function serve(dir: string, port: number): void {
  const stateFile = join(dir, "state.json");
  const state = existsSync(stateFile)
    ? JSON.parse(readFileSync(stateFile, "utf8")) as { secret: string; wrapped: string[] }
    : { secret: randomBytes(32).toString("hex"), wrapped: [] };
  const save = () => writeFileSync(stateFile, JSON.stringify(state), { mode: 0o600 });
  save();
  const kek = Buffer.from(state.secret, "hex");
  const digest = (value: Buffer) => createHash("sha256").update(value).digest("hex");
  let settings: KeyVaultSettings = {};
  const counts = { opened: 0, refused: 0 };

  const wrap = (raw: Buffer): Buffer => {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", kek, iv);
    const sealed = Buffer.concat([iv, cipher.update(raw), cipher.final(), cipher.getAuthTag()]);
    state.wrapped.push(digest(sealed));
    save();
    return sealed;
  };
  const unwrap = (sealed: Buffer): Buffer => {
    const decipher = createDecipheriv("aes-256-gcm", kek, sealed.subarray(0, 12));
    decipher.setAuthTag(sealed.subarray(sealed.length - 16));
    return Buffer.concat([decipher.update(sealed.subarray(12, sealed.length - 16)), decipher.final()]);
  };
  const refused = (sealed: Buffer) => settings.refuse === "all" || (settings.refuse ?? []).includes(state.wrapped.indexOf(digest(sealed)));

  const server = createServer({ key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) }, (req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      void (async () => {
        const path = new URL(req.url ?? "/", "https://service").pathname;
        const answer = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
        let body: Record<string, unknown> = {};
        try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<string, unknown>; } catch { /* a form (the sign-in) */ }
        if (path === CONTROL) {
          if (req.method === "POST") settings = body as KeyVaultSettings;
          return answer(200, { wrapped: state.wrapped.length, ...counts });
        }
        // the test's own look at a key: never slowed, refused or counted
        if (path === `${CONTROL}/open`) return answer(200, { value: unwrap(Buffer.from(String(body.value ?? ""), "base64url")).toString("base64url") });
        if (path.endsWith("/oauth2/v2.0/token")) return answer(200, { access_token: "fake-key-service-token", expires_in: 3600 });
        const operation = /^\/keys\/([\w-]+)(?:\/[\w-]+)?\/(wrapkey|unwrapkey)$/.exec(path);
        if (!operation || req.method !== "POST" || req.headers.authorization !== "Bearer fake-key-service-token") return answer(404, { error: "not found" });
        if (settings.delayMs) await sleep(settings.delayMs);
        const value = Buffer.from(String(body.value ?? ""), "base64url");
        if (operation[2] === "wrapkey" && settings.refuseWraps) return answer(503, { error: { code: "ServiceUnavailable" } });
        if (operation[2] === "wrapkey") return answer(200, { kid: `https://127.0.0.1:${port}/keys/${operation[1]}/v1`, value: wrap(value).toString("base64url") });
        if (refused(value)) { counts.refused++; return answer(403, { error: { code: "Forbidden" } }); }
        try {
          const raw = unwrap(value);
          counts.opened++;
          return answer(200, { value: raw.toString("base64url") });
        } catch {
          return answer(400, { error: { code: "BadParameter" } });
        }
      })().catch(() => res.destroy());
    });
  });
  server.listen(port, "127.0.0.1", () => process.stdout.write("ready\n"));
}

/** A certificate for 127.0.0.1 the server under test is told to trust. */
function writeCertificate(dir: string): void {
  const config = join(dir, "openssl.cnf");
  writeFileSync(config, "[req]\ndistinguished_name = dn\nx509_extensions = ext\nprompt = no\n[dn]\nCN = 127.0.0.1\n[ext]\nsubjectAltName = IP:127.0.0.1\nbasicConstraints = critical,CA:TRUE\n");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem"), "-days", "2", "-config", config], { stdio: "ignore" });
}

export async function startFakeKeyVault(dir: string): Promise<FakeKeyVault> {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeCertificate(dir);
  const port = await freePortBlock([0]);
  const base = `https://127.0.0.1:${port}`;
  const trust = readFileSync(join(dir, "cert.pem"));
  let child: ChildProcess | null = null;

  /** One request to the service, trusting its certificate only. */
  const ask = (path: string, body?: unknown): Promise<Record<string, unknown>> => {
    return new Promise((resolve, reject) => {
      const sent = request(`${base}${path}`, { method: body === undefined ? "GET" : "POST", ca: trust, headers: { authorization: "Bearer fake-key-service-token", "content-type": "application/json" } }, (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => (res.statusCode === 200 ? resolve(JSON.parse(text) as Record<string, unknown>) : reject(new Error(`key service answered ${res.statusCode}`))));
      });
      sent.on("error", reject);
      sent.end(body === undefined ? undefined : JSON.stringify(body));
    });
  };

  const start = async () => {
    const spawned = spawn(process.execPath, [fileURLToPath(import.meta.url), dir, String(port)], { stdio: ["ignore", "pipe", "inherit"] });
    child = spawned;
    await new Promise<void>((resolve, reject) => {
      spawned.stdout!.once("data", () => resolve());
      spawned.once("exit", () => reject(new Error("the key service did not start")));
    });
  };
  const kill = async () => {
    const running = child;
    child = null;
    if (!running || running.exitCode !== null) return;
    running.kill("SIGKILL");
    await waitForExit(running);
  };

  await start();
  return {
    env: {
      SAGAX_CONTENT_KEY_PROVIDER: "azure-keyvault",
      SAGAX_CONTENT_KEY_AZURE_KEY_URL: `${base}/keys/content`,
      SAGAX_CONTENT_KEY_AZURE_ALG: "A256KW",
      AZURE_TENANT_ID: "tenant", AZURE_CLIENT_ID: "client", AZURE_CLIENT_SECRET: "not-a-secret", AZURE_AUTHORITY_HOST: base,
      NODE_EXTRA_CA_CERTS: join(dir, "cert.pem"),
    },
    set: async (settings) => { await ask(CONTROL, settings); },
    stats: async () => await ask(CONTROL) as { wrapped: number; opened: number; refused: number },
    unwrap: async (wrapped) => Buffer.from(String((await ask(`${CONTROL}/open`, { value: Buffer.from(wrapped).toString("base64url") })).value), "base64url"),
    kill,
    start,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) serve(process.argv[2]!, Number(process.argv[3]));
