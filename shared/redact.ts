// Keeping secrets out of text that crosses a trust boundary: the native
// protocol log, tool titles, activity chips. The log keeps the shape (the
// name, the length) and loses the values.
//
// Single home in shared/ so the client (task timeline) and the server
// (redact.ts deep scrub, native tee) redact identically; server/redact.ts
// re-exports redactSecretsInText under its historical path.

/** Keep repeated redaction byte-for-byte stable. Persisted payloads can pass
 * through both a content scrub and the store-wide scrub; re-masking our own
 * marker would change its reported length (and any hash over the payload). */
const REDACTION_MARKER = /^«redacted \d+ chars»$/;

export const mask = (value: string) => (REDACTION_MARKER.test(value) ? value : `«redacted ${value.length} chars»`);

/** Replace every occurrence of the given values with `replacement`, in one
 * pass over the original text: crossing or nested matches (one value inside
 * another, or a value whose occurrences overlap) merge into one masked range,
 * so masking one value first can never leave part of another visible
 * (upstream #5282). Empty values are ignored. */
export function maskValues(text: string, values: Iterable<string>, replacement: string): string {
  const ranges: [number, number][] = [];
  for (const value of new Set(values)) {
    if (!value) continue;
    for (let start = text.indexOf(value); start !== -1; start = text.indexOf(value, start + 1)) ranges.push([start, start + value.length]);
  }
  if (!ranges.length) return text;
  ranges.sort((a, b) => a[0] - b[0]);
  let out = "";
  let cursor = 0;
  for (let i = 0; i < ranges.length; i++) {
    const start = ranges[i]![0];
    let end = ranges[i]![1];
    while (i + 1 < ranges.length && ranges[i + 1]![0] < end) end = Math.max(end, ranges[++i]![1]);
    out += text.slice(cursor, start) + replacement;
    cursor = end;
  }
  return out + text.slice(cursor);
}

/** Where `text` may be cut at or before `at` without cutting one of `values` in two: `at`, or the start of the
 * earliest value lying across the cut. The end of the text counts when it starts a value without finishing it: the
 * text that follows may finish it. */
export function cutOutsideValues(text: string, at: number, values: Iterable<string>): number {
  const list = [...new Set(values)].filter(Boolean);
  let cut = at;
  for (let moved = true; moved;) {
    moved = false;
    for (const value of list) {
      let start = text.indexOf(value, Math.max(0, cut - value.length + 1));
      if (start === -1 || start >= cut) {
        start = -1;
        for (let from = Math.max(0, text.length - value.length + 1); from < cut; from++) {
          if (text.charCodeAt(from) === value.charCodeAt(0) && value.startsWith(text.slice(from))) { start = from; break; }
        }
      }
      if (start !== -1 && start < cut) { cut = start; moved = true; }
    }
  }
  return cut;
}

// ── content-shaped secrets ────────────────────────────────────────────
// High precision on purpose: a generic "long hex/base64" heuristic would
// rewrite real code in the transcript, so only shapes that are unmistakably
// credentials match.

const KEY_PREFIXES: RegExp[] = [
  /\bom[dg]_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g, // desktop device and model-only credentials
  /\bsgx_brg_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g, // sandbox Perspicax bridge token (#4081)
  /\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{16,}/g, // anthropic / openai
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g, // stripe secret and restricted keys (port de l'amont)
  /\bxai-[A-Za-z0-9_-]{20,}/g, // xai (grok)
  /\bgsk_[A-Za-z0-9]{40,}/g, // groq
  /\bcsk-[A-Za-z0-9]{32,}/g, // cerebras
  /\bLLM\|\d{6,}\|[A-Za-z0-9_-]{16,}/g, // meta model api
  /\bhf_[A-Za-z0-9]{30,}/g, // hugging face
  /\bpypi-AgE[A-Za-z0-9_-]{82,}/g, // pypi and testpypi api tokens (macaroons)
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, // github classic
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g, // github fine-grained
  /\bxox[abposr]-[A-Za-z0-9-]{20,}/g, // slack
  /\bxapp-\d-[A-Za-z0-9-]{20,}/g, // slack app-level (socket mode) tokens
  /\bgl(?:pat|dt|rtr?)-[A-Za-z0-9_-]{20,}(?:\.[A-Za-z0-9_-]+)*/g, // gitlab personal, deploy and runner tokens (upstream #3926)
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, // aws access key id, long-term (AKIA) or temporary STS (ASIA)
  /\bAIza[0-9A-Za-z_-]{30,}/g, // google api key
  /\bnpm_[A-Za-z0-9]{20,}/g, // npm
  /\bwhsec_[A-Za-z0-9_-]+/g, // webhook secrets, alone or in an automation's address (upstream tip)
  /\bntn_[A-Za-z0-9]{46}(?![A-Za-z0-9_-])/g, // notion integration tokens (upstream #5428)
  /\bpplx-[A-Za-z0-9]{48}(?![A-Za-z0-9_-])/g, // perplexity api keys (upstream #5510)
  /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g, // sendgrid api keys
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, // jwt
];
const KEY_PREFIX_TESTS = KEY_PREFIXES.map((re) => new RegExp(re.source));
const PRIVATE_KEY_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;

/** Only shapes that are unmistakably a credential (a provider's key prefix, a private key block), never a name or a
 * placeholder: text holding one is a credential store, not instructions. */
export function holdsCredential(text: string): boolean {
  return PRIVATE_KEY_BLOCK.test(text) || KEY_PREFIX_TESTS.some((re) => re.test(text));
}

const BEARER = /(\bBearer\s+)([A-Za-z0-9._~+/=-]{12,})/g;
/** `Authorization: Basic dXNlcjpwYXNz`: the base64 is `user:password` in the clear. Only after an
 * Authorization header, so prose like "Basic configuration" stays (upstream #3985). */
const BASIC_AUTH = /(\bAuthorization["']?\s*[:=]\s*["']?Basic\s+)([A-Za-z0-9+/]{4,}={0,2})(?![A-Za-z0-9._~+/=-])/gi;
const PEM_BEGIN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/g;
const PEM_END = /-----END [A-Z ]*PRIVATE KEY-----/g;

/** Mask the body of every PEM private key block. Each BEGIN is paired with
 * the first END after it by two forward scans, never one pattern that
 * spans the body, so a text of many unclosed BEGIN lines stays linear. */
function maskPemBlocks(text: string): string {
  if (!text.includes("PRIVATE KEY-----")) return text;
  let out = "";
  let from = 0;
  PEM_BEGIN.lastIndex = 0;
  for (let begin = PEM_BEGIN.exec(text); begin; begin = PEM_BEGIN.exec(text)) {
    const bodyStart = begin.index + begin[0].length;
    PEM_END.lastIndex = bodyStart;
    const end = PEM_END.exec(text);
    // No END after this BEGIN: none after any later BEGIN either.
    if (!end) break;
    out += `${text.slice(from, begin.index)}${begin[0]}\n${mask(text.slice(bodyStart, end.index).trim())}\n${end[0]}`;
    from = end.index + end[0].length;
    PEM_BEGIN.lastIndex = from;
  }
  return out + text.slice(from);
}
/** key=value / key: value / key="value" where the key is secret-shaped.
 * The value must be a single token of some length; prose after a colon
 * ("password: leave blank…") has spaces and does not match. */
const KEY_VALUE =
  /\b((?:[A-Za-z0-9_-]*_)?(?:api[_-]?key|apikey|secret|token|password|passwd|authorization|auth[_-]?token|access[_-]?key|private[_-]?key)s?)(["']?\s*[=:]\s*)(["']?)([A-Za-z0-9._~+/=-]{8,})\3/gi;
/** `X_KEY=value`, `xai-key=value`: an assignment to a name that ENDS in key
 * is a credential whatever the value looks like, so no length floor. The
 * separator before `key` is what keeps `hotkey=` and `keyboard=` out. */
const KEY_SUFFIX_ASSIGNMENT = /\b([A-Za-z][A-Za-z0-9_-]*[_-]key)s?(=)(["']?)([A-Za-z0-9._~+/=-]+)\3/gi;
/** `--token abc`, `--password=abc`: the flag names a secret; the value is
 * whatever single token follows, never another flag. */
const SECRET_FLAG = /(--(?:token|password|passwd|api-key|apikey|secret|access-key|auth-token)(?:=|\s+))(["']?)(?!-)([A-Za-z0-9._~+/=-]+)\2/gi;
/** `scheme://user:secret@host`: the password in a URL's userinfo. */
const URL_USERINFO = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@'"]+:)([^\s/@'"«»]+)(@)/gi;

/** A key shape cut by a "…": what a title or a preview kept of a key once
 * it was shortened. Too short for KEY_PREFIXES, still part of the key.
 * Includes xapp-, glpat- family and whsec_ (Lot A0). */
const CUT_KEY = /\b(?:om[dg]_|sk-|[sr]k_(?:live|test)_|xai-|gsk_|csk-|hf_|pypi-AgE|gh[pousr]_|github_pat_|xox[abposr]-|xapp-|gl(?:pat|dt|rtr?)-|A[KS]IA|AIza|npm_|whsec_|SG\.|eyJ)[A-Za-z0-9_.-]*(?=…)/g;

/** Mask the start of a key left in front of an ellipsis by a cut made
 * before any redaction (an older automatic task title, say). */
export function redactCutSecrets(text: string): string {
  return text && text.includes("…") ? text.replace(CUT_KEY, (m) => mask(m)) : text;
}

// A saved website password or a vault fill has no shape: it is known by value.
// The server registers a scrubber for the values it holds (filled-secret-guard),
// and every redaction below runs it first. Nothing registers one in a client,
// where this is a no-op.

/** What a held secret becomes wherever it would have appeared (upstream tip). */
export const HELD_SECRET_MASK = "••••••";

/** Each scrubber, with where a text may be cut without cutting one of its values (cutOutsideValues) when it says. */
const heldSecretScrubbers = new Map<(text: string) => string, ((text: string, at: number) => number) | undefined>();

/** Register a scrubber for held secret values; returns its removal. `cut` tells a text read piece by piece where
 * it may be cut without cutting one of those values in two (streamedSecretCut). */
export function addHeldSecretScrubber(scrub: (text: string) => string, cut?: (text: string, at: number) => number): () => void {
  heldSecretScrubbers.set(scrub, cut);
  return () => { heldSecretScrubbers.delete(scrub); };
}

/** Replace every held secret value in `text` with the mask. */
export function scrubHeldSecrets(text: string): string {
  if (!text || heldSecretScrubbers.size === 0) return text;
  let out = text;
  for (const scrub of heldSecretScrubbers.keys()) out = scrub(out);
  return out;
}

export function redactSecretsInText(text: string): string {
  if (!text) return text;
  // Held values first: a short one-time code is still a secret.
  const held = scrubHeldSecrets(text);
  if (held.length < 8) return held;
  let out = held;
  out = maskPemBlocks(out);
  for (const re of KEY_PREFIXES) out = out.replace(re, (m) => mask(m));
  out = out.replace(BEARER, (_m, lead: string, tok: string) => `${lead}${mask(tok)}`);
  out = out.replace(BASIC_AUTH, (_m, lead: string, creds: string) => `${lead}${mask(creds)}`);
  out = out.replace(KEY_VALUE, (_m, key: string, sep: string, quote: string, value: string) => `${key}${sep}${quote}${mask(value)}${quote}`);
  out = out.replace(KEY_SUFFIX_ASSIGNMENT, (_m, key: string, sep: string, quote: string, value: string) => `${key}${sep}${quote}${mask(value)}${quote}`);
  out = out.replace(SECRET_FLAG, (_m, flag: string, quote: string, value: string) => `${flag}${quote}${mask(value)}${quote}`);
  out = out.replace(URL_USERINFO, (_m, lead: string, secret: string, at: string) => `${lead}${mask(secret)}${at}`);
  return out;
}

/** The longest unfinished line that waits for its end, and the longest open private key block. Past them the text is
 * written as it stands, except a secret keyword, which stays with its value however long that value already is. */
const UNFINISHED_LINE_MAX = 4096;
const UNFINISHED_KEY_BLOCK_MAX = 16_384;

const tokenChar = (char: string) => /[A-Za-z0-9._~+/=-]/.test(char);
const urlChar = (char: string) => !/[\s/@'"«»]/.test(char);

/** Keyword plus the separator in front of its value. `value` says whether the next character is still that value.
 * A key prefix is its own keyword: the characters after it are the value, so a cut cannot fall between the two. */
const SECRET_INTRODUCERS: { re: RegExp; value: (char: string) => boolean; port?: boolean }[] = [
  { re: /\bBearer\s+/g, value: tokenChar },
  { re: /\bAuthorization["']?\s*[:=]\s*["']?Basic\s+/gi, value: tokenChar },
  { re: /\b(?:[A-Za-z0-9_-]*_)?(?:api[_-]?key|apikey|secret|token|password|passwd|authorization|auth[_-]?token|access[_-]?key|private[_-]?key)s?["']?\s*[=:]\s*["']?/gi, value: tokenChar },
  { re: /\b[A-Za-z][A-Za-z0-9_-]*[_-]keys?=["']?/gi, value: tokenChar },
  { re: /--(?:token|password|passwd|api-key|apikey|secret|access-key|auth-token)(?:=|\s+)["']?/gi, value: tokenChar },
  { re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@'"]+:/gi, value: urlChar, port: true },
  { re: /\bLLM\|/g, value: (char) => tokenChar(char) || char === "|" },
  { re: /\b(?:om[dg]_|sgx_brg_|sk-(?:ant-|proj-|live-|test-)?|(?:sk|rk)_(?:live|test)_|xai-|gsk_|csk-|hf_|pypi-AgE|(?:ghp|gho|ghu|ghs|ghr)_|github_pat_|xox[abposr]-|xapp-\d-|gl(?:pat|dt|rtr?)-|(?:AKIA|ASIA)|AIza|npm_|whsec_|ntn_|pplx-|SG\.|eyJ)/g, value: tokenChar },
];

interface OpenSecret { start: number; valueStart: number }

function introducers(line: string): { start: number; valueStart: number; value: (char: string) => boolean; port: boolean }[] {
  const found: { start: number; valueStart: number; value: (char: string) => boolean; port: boolean }[] = [];
  for (const intro of SECRET_INTRODUCERS) {
    intro.re.lastIndex = 0;
    for (let match = intro.re.exec(line); match; match = intro.re.exec(line)) {
      found.push({ start: match.index, valueStart: match.index + match[0].length, value: intro.value, port: intro.port === true });
    }
  }
  return found;
}

/** The open secret that reaches the end of `text`, if the last line stops inside one. A port (digits only after the
 * colon of an address) is not one: the masking confirms a password in an address only once `@` has arrived. */
function openSecretAtEnd(text: string): OpenSecret | null {
  const lineStart = text.lastIndexOf("\n") + 1;
  const line = text.slice(lineStart);
  let best: OpenSecret | null = null;
  for (const intro of introducers(line)) {
    let at = intro.valueStart;
    while (at < line.length && intro.value(line[at]!)) at++;
    if (at !== line.length) continue;
    const value = line.slice(intro.valueStart);
    if (intro.port && /^\d*$/.test(value)) continue;
    const start = lineStart + intro.start;
    if (!best || start < best.start) best = { start, valueStart: lineStart + intro.valueStart };
  }
  return best;
}

/** Move `cut` back to the start of a keyword whose value crosses it. The tail may then be longer than the chunk: a
 * value is not split off from the keyword that makes it a secret. */
function cutBeforeOpenSecret(text: string, cut: number): number {
  const lineStart = text.lastIndexOf("\n", Math.max(0, cut - 1)) + 1;
  const line = text.slice(lineStart);
  const at = cut - lineStart;
  let moved = at;
  for (const intro of introducers(line)) {
    if (intro.start >= at || intro.start >= moved) continue;
    let open = intro.valueStart > at;
    if (!open && intro.valueStart <= at) {
      open = true;
      for (let i = intro.valueStart; i < at; i++) if (!intro.value(line[i]!)) { open = false; break; }
      if (open) open = at < line.length && intro.value(line[at]!);
    }
    if (open) moved = intro.start;
  }
  return lineStart + moved;
}

/** What a flush must keep so the rest of an open value is still masked with its keyword. Empty when the line does
 * not end inside a secret. */
export function unfinishedSecretTail(text: string): string {
  const open = openSecretAtEnd(text);
  return open ? text.slice(open.start) : "";
}

/** A text that arrives piece by piece is redacted piece by piece, and a secret cut in two passes the masking one half
 * at a time. This is where the text read so far may be cut: what comes before is redacted now, what comes after waits
 * for the text that follows and is redacted with it. The cut is at the last line break, since a key, a header or an
 * assignment is read on one line; before a private key block whose end is not on a finished line; and never inside a
 * held value, or an end that starts one. A line longer than UNFINISHED_LINE_MAX is cut on a space, never between a
 * secret keyword and its value. */
export function streamedSecretCut(text: string): number {
  let cut = text.lastIndexOf("\n") + 1;
  if (text.length - cut > UNFINISHED_LINE_MAX) {
    cut = text.length;
    while (cut > text.length - UNFINISHED_LINE_MAX && !/\s/.test(text[cut - 1]!)) cut--;
    cut = cutBeforeOpenSecret(text, cut);
  }
  if (text.includes("PRIVATE KEY-----")) {
    let begin = -1;
    PEM_BEGIN.lastIndex = 0;
    for (let found = PEM_BEGIN.exec(text); found && found.index < cut; found = PEM_BEGIN.exec(text)) begin = found.index;
    PEM_END.lastIndex = Math.max(begin, 0);
    const end = begin === -1 ? null : PEM_END.exec(text);
    if (begin !== -1 && text.length - begin <= UNFINISHED_KEY_BLOCK_MAX && (!end || end.index + end[0].length > cut)) cut = begin;
  }
  // until no list moves it: a cut one list moved back may now lie inside a value of another
  for (let moved = cut > 0; moved;) {
    moved = false;
    for (const outside of heldSecretScrubbers.values()) {
      const at = outside && cut > 0 ? outside(text, cut) : cut;
      if (at < cut) { cut = at; moved = true; }
    }
  }
  return cut;
}

/** A text the log has to write before its stream ends. The prefix of a secret that has not arrived yet is masked;
 * a finished secret is left for the ordinary redaction, and ordinary words stay as they are. */
export function maskUncertainSecretPrefix(text: string): string {
  if (!text) return text;
  let cut = text.length;
  for (let moved = true; moved;) {
    moved = false;
    for (const outside of heldSecretScrubbers.values()) {
      const at = outside ? outside(text, cut) : cut;
      if (at < cut) { cut = at; moved = true; }
    }
  }
  const begin = text.search(/-----BEGIN [A-Z ]*PRIVATE KEY-----/);
  if (begin !== -1 && begin < cut) {
    PEM_END.lastIndex = begin;
    if (!PEM_END.exec(text)) cut = begin;
  }
  const line = text.slice(text.lastIndexOf("\n") + 1);
  const shaped = /(?:^|[^A-Za-z0-9_])((?:om[dg]_|sk-|sk_|rk_|xai-|gsk_|csk-|hf_|pypi-AgE|gh[pousr]_|github_pat_|xox[abposr]-|xapp-|gl(?:pat|dt|rtr?)-|(?:AKIA|ASIA)|AIza|npm_|whsec_|ntn_|pplx-|SG\.|eyJ)[A-Za-z0-9._~+/=-]*)$/.exec(line);
  const bearer = /Bearer\s+([A-Za-z0-9._~+/=-]+)$/i.exec(line);
  for (const found of [shaped, bearer]) {
    if (!found) continue;
    const token = found[1]!;
    const at = text.length - token.length;
    if (at < cut && redactSecretsInText(token) === token) cut = at;
  }
  // An assignment flushed before its value is long enough is not a shape above. Mask the value anyway: the keyword
  // stays, and the caller keeps it so the characters that arrive next are masked with it.
  const open = openSecretAtEnd(text);
  if (open && open.valueStart < text.length && open.valueStart < cut) cut = open.valueStart;
  return cut < text.length ? text.slice(0, cut) + HELD_SECRET_MASK : text;
}
