// Keeping secrets out of text that crosses a trust boundary: the native
// protocol log, tool titles, activity chips. The log keeps the shape (the
// name, the length) and loses the values.
//
// Single home in shared/ so the client (task timeline) and the server
// (redact.ts deep scrub, native tee) redact identically; server/redact.ts
// re-exports redactSecretsInText under its historical path.

/** Keep repeated redaction byte-for-byte stable. Persisted payloads can pass
 * through both a content scrub and the store-wide scrub; re-masking our own
 * marker would change its reported length (and any hash over the payload).
 * `[redacted]` is the marker other scrubbers put in place of a value they
 * dropped (a tool preview, a mail error): no value is left to measure. */
const REDACTION_MARKER = /^(?:«redacted \d+ chars»|\[redacted\])$/;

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
  return maskRanges(text, ranges, replacement);
}

function maskRanges(text: string, ranges: [number, number][], replacement?: string): string {
  if (!ranges.length) return text;
  ranges.sort((a, b) => a[0] - b[0]);
  let out = "";
  let cursor = 0;
  for (let i = 0; i < ranges.length; i++) {
    const start = ranges[i]![0];
    let end = ranges[i]![1];
    while (i + 1 < ranges.length && ranges[i + 1]![0] < end) end = Math.max(end, ranges[++i]![1]);
    out += text.slice(cursor, start) + (replacement ?? mask(text.slice(start, end)));
    cursor = end;
  }
  return out + text.slice(cursor);
}

// ── content-shaped secrets ────────────────────────────────────────────
// High precision on purpose: a generic "long hex/base64" heuristic would
// rewrite real code in the transcript, so only shapes that are unmistakably
// credentials match.

const SK_KEY = /sk-[A-Za-z0-9_-]{16,}/g;
/** A JWT, or the rest of a run that starts like one and is none: stepping over
 * the whole run keeps each `eyJ` in it from reading the same run again. */
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b|\beyJ[A-Za-z0-9_-]*/g;
const SK_PROVIDER_PREFIXES = ["sk-proj-", "sk-ant-", "sk-live-", "sk-test-", "sk-svcacct-", "sk-or-", "sk-admin-"];
const KEY_PREFIXES: RegExp[] = [
  /\bom[dg]_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g, // desktop device and model-only credentials
  /\bsgx_brg_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g, // sandbox Perspicax bridge token (#4081)
  SK_KEY,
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
  /\bya29\.[A-Za-z0-9_.-]{12,}/g, // Google OAuth access token
  /\bAIza[0-9A-Za-z_-]{30,}/g, // google api key
  /\bnpm_[A-Za-z0-9]{20,}/g, // npm
  /\bwhsec_[A-Za-z0-9_-]+/g, // webhook secrets, alone or in an automation's address (upstream tip)
  /\bntn_[A-Za-z0-9]{46}(?![A-Za-z0-9_-])/g, // notion integration tokens (upstream #5428)
  /\bpplx-[A-Za-z0-9]{48}(?![A-Za-z0-9_-])/g, // perplexity api keys (upstream #5510)
  /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g, // sendgrid api keys
  JWT,
];

function* credentialMatches(text: string) {
  for (const re of KEY_PREFIXES) {
    for (const match of text.matchAll(re)) {
      // Consume the entire run before checking for a CSS name so nested prefixes never rescan it.
      if (
        re === SK_KEY &&
        !/[A-Z0-9]/.test(match[0]) &&
        !SK_PROVIDER_PREFIXES.some((prefix) => match[0].startsWith(prefix))
      ) continue;
      if (re === JWT && !match[0].includes(".")) continue;
      yield match;
    }
  }
}

const PRIVATE_KEY_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;

/** Only shapes that are unmistakably a credential (a provider's key prefix, a private key block), never a name or a
 * placeholder: text holding one is a credential store, not instructions. */
export function holdsCredential(text: string): boolean {
  return PRIVATE_KEY_BLOCK.test(text) || !credentialMatches(text).next().done;
}

// Exempt documentation words only when they occupy the entire token.
const BEARER = /(\bBearer\s+)(?!(?:authentication|authorization|auth|tokens?|scheme|headers?|credentials|prefix|string|value)(?![A-Za-z0-9._~+/=-]))([A-Za-z0-9._~+/=-]{12,})/g;
const BEARER_HEADER = /(\bAuthorization["']?\s*[:=]\s*["']?Bearer\s+)([A-Za-z0-9._~+/=-]{12,})/gi;
/** `Authorization: Basic dXNlcjpwYXNz`: the base64 is `user:password` in the clear. Only after an
 * Authorization header, so prose like "Basic configuration" stays (upstream #3985). */
const BASIC_AUTH = /(\bAuthorization["']?\s*[:=]\s*["']?Basic\s+)([A-Za-z0-9+/]{4,}={0,2})(?![A-Za-z0-9._~+/=-])/gi;
const PEM_BEGIN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/g;
const PEM_END = /-----END [A-Z ]*PRIVATE KEY-----/g;

/** Mask the body of every PEM private key block. Each BEGIN is paired with
 * the first END after it by two forward scans, never one pattern that
 * spans the body, so a text of many unclosed BEGIN lines stays linear. */
function collectPemBodies(text: string, ranges: [number, number][]): void {
  if (!text.includes("PRIVATE KEY-----")) return;
  PEM_BEGIN.lastIndex = 0;
  for (let begin = PEM_BEGIN.exec(text); begin; begin = PEM_BEGIN.exec(text)) {
    const bodyStart = begin.index + begin[0].length;
    PEM_END.lastIndex = bodyStart;
    const end = PEM_END.exec(text);
    if (!end) break;
    const body = text.slice(bodyStart, end.index);
    const start = bodyStart + body.length - body.trimStart().length;
    ranges.push([start, start + body.trim().length]);
    PEM_BEGIN.lastIndex = PEM_END.lastIndex;
  }
}
// The name in front of a value can be long, and a text can hold many places
// where such a name could start. The patterns below therefore find the fixed
// word that ends the name first (`token`, `_key=`, `://`) and look at what
// stands before it once, so the time stays in proportion to the text.

/** key=value / key: value / key="value" where the key is secret-shaped.
 * The value must be a single token of some length; prose after a colon
 * ("password: leave blank…") has spaces and does not match. */
const KEY_VALUE =
  /(?:\b|_)(?:api[_-]?key|apikey|secret|token|password|passwd|authorization|auth[_-]?token|access[_-]?key|private[_-]?key)s?["']?\s*[=:]\s*(["']?)([A-Za-z0-9._~+/=-]{8,})\1/gi;
/** `X_KEY=value`, `xai-key=value`: an assignment to a name that ENDS in key
 * is a credential whatever the value looks like, so no length floor. The
 * separator before `key` is what keeps `hotkey=` and `keyboard=` out. */
const KEY_SUFFIX_ASSIGNMENT = /[_-]keys?=(?<=\b[A-Za-z][A-Za-z0-9_-]*[_-]keys?=)(["']?)([A-Za-z0-9._~+/=-]+)\1/gi;
/** `--token abc`, `--password=abc`: the flag names a secret; the value is
 * whatever single token follows, never another flag. */
const SECRET_FLAG = /(--(?:token|password|passwd|api-key|apikey|secret|access-key|auth-token)(?:=|\s+))(["']?)(?!-)([A-Za-z0-9._~+/=-]+)\2/gi;
/** `scheme://user:secret@host`: the password in a URL's userinfo. */
const URL_USERINFO = /:\/\/(?<=\b[a-z][a-z0-9+.-]*:\/\/)[^\s/:@'"]+:([^\s/@'"«»]+)@/gi;

/** A key shape cut by a "…": what a title or a preview kept of a key once
 * it was shortened. Too short for KEY_PREFIXES, still part of the key.
 * Includes xapp-, glpat- family and whsec_ (Lot A0). */
const CUT_KEY = /\b(?:om[dg]_|sk-|[sr]k_(?:live|test)_|xai-|gsk_|csk-|hf_|pypi-AgE|gh[pousr]_|github_pat_|xox[abposr]-|xapp-|gl(?:pat|dt|rtr?)-|A[KS]IA|AIza|ya29\.|npm_|whsec_|SG\.|eyJ)[A-Za-z0-9_.-]*(?=…)/g;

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

/** The end of a text that starts a held value without finishing it: where that end starts (the text's length when
 * it starts none) and how many more characters the longest such value still needs. */
export interface OpenValue { start: number; more: number }

/** OpenValue of `text` for a list of values. A value that is whole in the text is the scrubber's to mask. */
export function openValueAt(text: string, values: Iterable<string>): OpenValue {
  const open = { start: text.length, more: 0 };
  if (!text) return open;
  const last = text.charCodeAt(text.length - 1);
  for (const value of values) {
    for (let length = Math.min(value.length - 1, text.length); length > 0; length--) {
      if (value.charCodeAt(length - 1) !== last || !text.endsWith(value.slice(0, length))) continue;
      open.start = Math.min(open.start, text.length - length);
      open.more = Math.max(open.more, value.length - length);
    }
  }
  return open;
}

/** Each scrubber, with the OpenValue of a text for the values it holds when it can tell. */
const heldSecretScrubbers = new Map<(text: string) => string, ((text: string) => OpenValue) | undefined>();

/** Register a scrubber for held secret values; returns its removal. `open` is what lets a text read in pieces
 * (server/harness/stream-log-mask.ts) keep back an end that starts one of those values: a list of values registers
 * it, with openValueAt. */
export function addHeldSecretScrubber(scrub: (text: string) => string, open?: (text: string) => OpenValue): () => void {
  heldSecretScrubbers.set(scrub, open);
  return () => { heldSecretScrubbers.delete(scrub); };
}

/** Replace every held secret value in `text` with the mask. */
export function scrubHeldSecrets(text: string): string {
  if (!text || heldSecretScrubbers.size === 0) return text;
  let out = text;
  for (const scrub of heldSecretScrubbers.keys()) out = scrub(out);
  return out;
}

/** OpenValue of `text` over every registered list of held values. */
export function openHeldSecretAt(text: string): OpenValue {
  const open = { start: text.length, more: 0 };
  for (const tell of heldSecretScrubbers.values()) {
    const found = tell?.(text);
    if (!found) continue;
    open.start = Math.min(open.start, found.start);
    open.more = Math.max(open.more, found.more);
  }
  return open;
}

// ── a text read in pieces ─────────────────────────────────────────────
// What server/harness/stream-log-mask.ts has to know about the shapes above. It lives here so that a shape and
// these facts change together: that module knows no shape of its own.

/** The most words (runs of characters with no white space) one match of a shape above can touch:
 * `Authorization : "Basic value`. A new shape that touches more raises this. The two secrets that can touch more say
 * so themselves: a private key block (openPrivateKeyAt) and a held value (openHeldSecretAt). */
export const SECRET_SHAPE_WORDS = 4;

const PEM_BEGIN_START = "-----BEGIN";
const PEM_BEGIN_UNFINISHED = /^-----BEGIN[A-Z ]*-{0,4}$/;

/** Where the private key block still open at the end of `text` starts: a BEGIN line with no END line after it, or
 * the end of the text when it may be a BEGIN line still being written. -1 when nothing is open. The body of a block
 * is masked only once its END line has arrived. */
export function openPrivateKeyAt(text: string): number {
  for (let from = 0, at = text.indexOf(PEM_BEGIN_START); at !== -1; at = text.indexOf(PEM_BEGIN_START, from)) {
    PEM_BEGIN.lastIndex = at;
    const begin = PEM_BEGIN.exec(text);
    if (begin?.index !== at) {
      if (PEM_BEGIN_UNFINISHED.test(text.slice(at))) return at;
      from = at + 1;
      continue;
    }
    const end = privateKeyEndAt(text, at + begin[0].length);
    if (end === -1) return at;
    from = end;
  }
  for (let length = Math.min(PEM_BEGIN_START.length - 1, text.length); length > 0; length--) {
    if (text.endsWith(PEM_BEGIN_START.slice(0, length))) return text.length - length;
  }
  return -1;
}

/** The end of the first END line of a private key block at or after `from`, or -1. */
export function privateKeyEndAt(text: string, from = 0): number {
  PEM_END.lastIndex = from;
  const end = PEM_END.exec(text);
  return end ? end.index + end[0].length : -1;
}

// Only the value capture is sensitive. Keep labels, quotes and URL delimiters.
type ValuePattern = readonly [RegExp, number];
const valuePatterns = (patterns: readonly ValuePattern[]): ValuePattern[] =>
  patterns.map(([re, group]) => [new RegExp(re.source, re.flags + "d"), group] as const);
/** Values a text can only hold as a credential, whatever stands around them. */
const KNOWN_VALUE_PATTERNS = valuePatterns([[BEARER, 2], [BEARER_HEADER, 2], [BASIC_AUTH, 2]]);
/** Values known by the name they are assigned to. In page source such an
 * assignment can be ordinary code, so redactKnownSecrets leaves them. */
const ASSIGNED_VALUE_PATTERNS = valuePatterns([[KEY_VALUE, 2], [KEY_SUFFIX_ASSIGNMENT, 2], [SECRET_FLAG, 3], [URL_USERINFO, 1]]);
const ALL_VALUE_PATTERNS = [...KNOWN_VALUE_PATTERNS, ...ASSIGNED_VALUE_PATTERNS];

function redactWith(text: string, patterns: readonly ValuePattern[]): string {
  if (!text) return text;
  // Held values first: a short one-time code is still a secret.
  const held = scrubHeldSecrets(text);
  if (held.length < 8) return held;
  // Match against one snapshot so a shorter mask cannot hide the start
  // of a longer credential from another detector.
  const ranges: [number, number][] = [];
  collectPemBodies(held, ranges);
  for (const match of credentialMatches(held)) {
    ranges.push([match.index, match.index + match[0].length]);
  }
  for (const [re, group] of patterns) {
    for (const match of held.matchAll(re)) {
      const range = match.indices?.[group];
      if (range) ranges.push(range);
    }
  }
  return maskRanges(held, ranges);
}

/** For executable page source, where an assignment can be ordinary code. */
export function redactKnownSecrets(text: string): string {
  return redactWith(text, KNOWN_VALUE_PATTERNS);
}

export function redactSecretsInText(text: string): string {
  return redactWith(text, ALL_VALUE_PATTERNS);
}
