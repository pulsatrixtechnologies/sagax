// `codex exec --ignore-user-config` skips config.toml and every provider the person declared there: a background
// call on one fails with "Model provider `x` not found" (codex-cli 0.167). Such a call carries the provider's own
// table as `-c` overrides. Security: a bearer token or a header, however its table is written (its own table, a
// dotted key or an inline table), moves into the child's environment instead of argv, where a process listing would
// show it; a header that cannot be read as a string is left out. What neither argv nor the environment can carry
// (a query parameter, an address with a query or a sign-in in it, a header whose quoted name holds a dot) goes with
// the whole table in a config.toml of the call's own (codexConfigProviderFile): Codex has no environment form for
// those. An address that cannot be decoded is one of those: it is never copied into argv as written.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { decodeCodexSelection } from "./codex-catalog.ts";
import { codexHome } from "./codex-identity.ts";

/** Providers Codex defines itself, so config.toml has nothing to carry. */
const BUILT_IN = new Set(["openai", "oss", "ollama", "lmstudio"]);
const BARE_KEY = /^[A-Za-z0-9_-]+$/;
const KEY_PART = String.raw`(?:[A-Za-z0-9_-]+|"(?:[^"\\]|\\.)*"|'[^']*')`;
const KEY_LINE = new RegExp(String.raw`^(${KEY_PART}(?:\s*\.\s*${KEY_PART})*)\s*=\s*(.*)$`);

/** A key path below `model_providers.<id>` and its TOML value as written, never an inline table. */
interface Entry { path: string[]; raw: string }

/** `-c` overrides that declare the provider `modelId` runs on, read from the person's Codex home, plus the
 * environment variables holding whatever must not travel in argv. None when its table goes in a file of the call's
 * own (codexConfigProviderFile). */
export function codexConfigProviderArgs(env: Record<string, string | undefined>, modelId: string | null | undefined): string[] {
  const found = declared(env, modelId);
  return found && !ownFile(found.entries) ? overrides(env, found.provider, found.entries) : [];
}

/** The config.toml of a Codex home made for one call: the provider's table as the person wrote it, when it holds what
 * neither argv nor the environment can carry. Null otherwise. A provider that also signs in with the person's Codex
 * account keeps that flag in the file, plus the credentials store when it is not the default file store, so the call
 * can still use the sign-in that lives in their own Codex home. */
export function codexConfigProviderFile(env: Record<string, string | undefined>, modelId: string | null | undefined): string | null {
  const found = declared(env, modelId);
  if (!found || !ownFile(found.entries)) return null;
  const signsIn = found.entries.some(({ path, raw }) => path.join(".") === "requires_openai_auth" && raw === "true");
  const preface = signsIn && found.signIn ? `cli_auth_credentials_store = "${found.signIn}"\n` : "";
  return preface + found.entries.filter((entry) => !unreadableHeader(entry))
    .map(({ path, raw }) => `${["model_providers", found.provider, ...path].map((part) => BARE_KEY.test(part) ? part : JSON.stringify(part)).join(".")} = ${raw}\n`).join("");
}

function declared(env: Record<string, string | undefined>, modelId: string | null | undefined): { provider: string; entries: Entry[]; signIn: string | null } | null {
  const provider = decodeCodexSelection(modelId).modelProvider;
  const home = codexHome(env);
  if (!provider || BUILT_IN.has(provider) || !BARE_KEY.test(provider) || !home) return null;
  let profiles: string[] = [];
  try {
    profiles = readdirSync(home).filter((file) => file.endsWith(".config.toml")).sort();
  } catch {}
  for (const file of ["config.toml", ...profiles]) {
    let text: string;
    try {
      text = readFileSync(join(home, file), "utf8");
    } catch {
      continue;
    }
    const entries = providerTable(text, provider);
    if (entries.length) return { provider, entries, signIn: signInFor(home, file, text) };
  }
  return null;
}

/** `keyring` or `ephemeral` when the person's config says so. The file store is Codex's default, so it is not repeated. */
function signInStore(text: string): string | null {
  return /^cli_auth_credentials_store\s*=\s*"(keyring|ephemeral)"\s*(?:#.*)?$/m.exec(text)?.[1] ?? null;
}

function signInFor(home: string, file: string, text: string): string | null {
  const own = signInStore(text);
  if (own || file === "config.toml") return own;
  try { return signInStore(readFileSync(join(home, "config.toml"), "utf8")); } catch { return null; }
}

/** An entry a `-c` override must not or cannot carry: its value may hold a key Codex reads from no environment variable
 * (a query parameter, an address with a query or a sign-in in it), or a name on its path is not a bare key (a quoted
 * header name with a dot in it), which neither an override's dotted path nor `env_http_headers` can spell. */
function fileOnly({ path, raw }: Entry): boolean {
  if (path[0] === "query_params" || !path.every((part) => BARE_KEY.test(part))) return true;
  if (path.join(".") !== "base_url") return false;
  const address = stringValue(raw);
  // A quoted address that cannot be decoded still may hide a query. It stays in the call's own file, never in argv.
  if (address === null) return raw.startsWith('"') || raw.startsWith("'");
  const url = URL.canParse(address) ? new URL(address) : null;
  return url ? Boolean(url.search || url.username || url.password) : /[?@]/.test(address);
}

const unreadableHeader = ({ path, raw }: Entry) => path[0] === "http_headers" && (path.length !== 2 || stringValue(raw) === null);

function ownFile(entries: Entry[]): boolean {
  return entries.some((entry) => fileOnly(entry) && !unreadableHeader(entry));
}

function splitKey(text: string): string[] | null {
  const parts: string[] = [];
  const part = new RegExp(String.raw`\s*(?:([A-Za-z0-9_-]+)|"((?:[^"\\]|\\.)*)"|'([^']*)')\s*(\.|$)`, "y");
  for (let index = 0; index < text.length;) {
    part.lastIndex = index;
    const match = part.exec(text);
    if (!match) return null;
    let name = match[1] ?? match[3] ?? "";
    // a basic string's escapes are the ones TOML reads, including an eight-digit unicode escape
    if (match[2] !== undefined) {
      const decoded = decodeTomlBasic(match[2]);
      if (decoded === null) return null;
      name = decoded;
    }
    parts.push(name);
    index = part.lastIndex;
    if (!match[4]) break;
  }
  return parts.length ? parts : null;
}

/** The value starting `text` on line `at`, up to its comment; an open array runs on to the next lines. */
function scanValue(lines: string[], at: number, text: string): { raw: string | null; next: number } {
  const triple = /^("""|''')/.exec(text)?.[1];
  if (triple) {
    let next = at + 1;
    if (!text.slice(3).includes(triple)) while (next < lines.length && !lines[next++]!.includes(triple));
    return { raw: null, next };
  }
  let raw = "";
  let depth = 0;
  let quote = "";
  for (let index = at, line = text; ; line = lines[index]?.trim() ?? "") {
    let end = line.length;
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (quote) {
        if (char === "\\" && quote === '"') i++;
        else if (char === quote) quote = "";
      } else if (char === '"' || char === "'") quote = char;
      else if (char === "[" || char === "{") depth++;
      else if (char === "]" || char === "}") depth--;
      else if (char === "#") { end = i; break; }
    }
    raw += `${raw ? " " : ""}${line.slice(0, end).trim()}`;
    index++;
    if (depth <= 0 || quote || index >= lines.length) return { raw: depth === 0 && !quote && raw ? raw : null, next: index };
  }
}

/** Every key under `model_providers.<id>`, whether set in its table, a subtable, a parent table or dotted. */
function providerTable(text: string, provider: string): Entry[] {
  const entries: Entry[] = [];
  const lines = text.split(/\r?\n/);
  let table: string[] | null = [];
  for (let index = 0; index < lines.length;) {
    const line = lines[index]!.trim();
    if (!line || line.startsWith("#")) { index++; continue; }
    if (line.startsWith("[")) {
      const header = /^\[([^[\]]+)\]\s*(?:#.*)?$/.exec(line);
      table = header ? splitKey(header[1]!) : null;
      index++;
      continue;
    }
    const match = KEY_LINE.exec(line);
    if (!match) { index++; continue; }
    const { raw, next } = scanValue(lines, index, match[2]!);
    index = next;
    const key = splitKey(match[1]!);
    if (!raw || !table || !key) continue;
    for (const leaf of leaves([...table, ...key], raw)) {
      if (leaf.path[0] === "model_providers" && leaf.path[1] === provider) entries.push({ path: leaf.path.slice(2), raw: leaf.raw });
    }
  }
  return entries;
}

/** One entry per key an inline table holds, nested ones included; none for an inline table that does not parse, so
 * nothing it holds is copied as written. */
function leaves(path: string[], raw: string): Entry[] {
  if (!raw.startsWith("{")) return [{ path, raw }];
  const items = raw.endsWith("}") ? splitInline(raw.slice(1, -1)) : null;
  if (!items) return [];
  const found: Entry[] = [];
  for (const item of items) {
    const match = KEY_LINE.exec(item);
    const key = match ? splitKey(match[1]!) : null;
    if (!match || !key) return [];
    found.push(...leaves([...path, ...key], match[2]!.trim()));
  }
  return found;
}

/** The `key = value` items of an inline table's body, split at its own commas; null when a quote or bracket is open. */
function splitInline(body: string): string[] | null {
  const items: string[] = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const char = body[i];
    if (quote) {
      if (char === "\\" && quote === '"') i++;
      else if (char === quote) quote = "";
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "[" || char === "{") depth++;
    else if (char === "]" || char === "}") depth--;
    else if (char === "," && depth === 0) {
      items.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (quote || depth !== 0) return null;
  items.push(body.slice(start).trim());
  return items.filter(Boolean);
}

function stringValue(raw: string): string | null {
  if (raw.startsWith("'")) return raw.length >= 2 && raw.endsWith("'") ? raw.slice(1, -1) : null;
  if (!raw.startsWith('"') || raw.length < 2 || !raw.endsWith('"')) return null;
  return decodeTomlBasic(raw.slice(1, -1));
}

/** The body of a TOML basic string. Null when an escape is not one TOML allows, so the caller keeps the raw text private. */
function decodeTomlBasic(body: string): string | null {
  const simple = new Map<string, string>([["b", "\b"], ["t", "\t"], ["n", "\n"], ["f", "\f"], ["r", "\r"], ['"', '"'], ["\\", "\\"]]);
  let out = "";
  for (let i = 0; i < body.length; i++) {
    const char = body[i]!;
    if (char !== "\\") { out += char; continue; }
    const esc = body[++i];
    if (esc === undefined) return null;
    const known = simple.get(esc);
    if (known !== undefined) { out += known; continue; }
    const width = esc === "u" ? 4 : esc === "U" ? 8 : 0;
    if (!width) return null;
    const digits = body.slice(i + 1, i + 1 + width);
    if (digits.length !== width || !/^[0-9A-Fa-f]+$/.test(digits)) return null;
    const code = Number.parseInt(digits, 16);
    if (code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF)) return null;
    out += String.fromCodePoint(code);
    i += width;
  }
  return out;
}

function overrides(env: Record<string, string | undefined>, provider: string, entries: Entry[]): string[] {
  const args: string[] = [];
  const variable = (suffix: string) => `SAGAX_CODEX_${provider.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_${suffix}`;
  const set = (key: string, raw: string) => args.push("-c", `model_providers.${[provider, key].filter(Boolean).join(".")}=${raw}`);
  const token = entries.find((entry) => entry.path.join(".") === "experimental_bearer_token");
  const bearer = token ? stringValue(token.raw) : null;
  let headers = 0;
  for (const { path, raw } of entries) {
    if (fileOnly({ path, raw }) || path[0] === "experimental_bearer_token" || (bearer !== null && path[0] === "env_key")) continue;
    const value = path[0] === "http_headers" && path.length === 2 ? stringValue(raw) : null;
    if (value === null) {
      if (path[0] !== "http_headers") set(path.join("."), raw);
      continue;
    }
    const name = variable(`HEADER_${++headers}`);
    env[name] = value;
    set(`env_http_headers.${path[1]}`, JSON.stringify(name));
  }
  if (bearer !== null) {
    env[variable("TOKEN")] = bearer;
    set("env_key", JSON.stringify(variable("TOKEN")));
  }
  return args;
}
