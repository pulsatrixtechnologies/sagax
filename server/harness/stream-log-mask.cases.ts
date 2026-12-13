// The generated cases of the stream masking tests (stream-log-mask.test.ts, bus.stream-log.test.ts): one message per
// kind of secret the masking knows, and the checks both tests make on what the log wrote. Every value is invented.
import { noteFilledSecret, resetFilledSecrets } from "../vault/filled-secret-guard.ts";

const LETTERS = "Q7ZX2KV9WJ4HP8MB6TNY3RCG5DSF";

/** An invented value of `length` characters (capitals and digits, never two digits in a row), different for each
 * `seed`. No ordinary word of a test and no mask holds four characters in a row of it. */
export function invented(length: number, seed: number): string {
  let out = "";
  for (let at = 0; out.length < length; at++) out += LETTERS[(at + seed * 5) % LETTERS.length];
  return out;
}

/** One message with one secret: `lead + intro + value + close + tail`. `marks` are the parts no log may show. */
export interface SecretCase {
  name: string;
  /** What comes before the value and belongs to the secret's shape: an introducer, or a key's own prefix. */
  intro: string;
  value: string;
  close: string;
  marks: string[];
  /** A secret known by its value, not by a shape. */
  registered?: boolean;
}

/** Values the tests register, as a filled password is. One has more words than any shape. */
export const REGISTERED_WORD = "ZEBRA7QUILT2VORTEX9JUMP";
export const REGISTERED_WORDS = "KV9W J4HP 8MBT NY3R CG5D SF7Q";

export function registerValues(): void {
  noteFilledSecret(REGISTERED_WORD);
  noteFilledSecret(REGISTERED_WORDS);
}
export function forgetValues(): void {
  resetFilledSecrets();
}

const shaped = (name: string, intro: string, seed: number, close = "", length = 24): SecretCase => {
  const value = invented(length, seed);
  return { name, intro, value, close, marks: [value] };
};

/** An introducer and the value that follows it: every one shared/redact.ts handles. */
export const INTRODUCED: SecretCase[] = [
  shaped("bearer", "Bearer ", 1),
  shaped("bearer after its header", "Authorization: Bearer ", 2),
  shaped("bearer after several white spaces", "Bearer \n\t  ", 3),
  shaped("basic authorization", "Authorization: Basic ", 4),
  shaped("basic authorization, spaced and quoted", 'Authorization : "Basic ', 5, '"'),
  shaped("basic authorization with an equal sign", "authorization=Basic ", 6),
  shaped("password after a colon", "password: ", 7),
  shaped("password after an equal sign", "password=", 8),
  shaped("quoted api key", 'api_key="', 9, '"'),
  shaped("spaced token assignment", "MY_TOKEN = ", 10),
  shaped("single quoted secret", "client_secret: '", 11, "'"),
  shaped("assignment to a name that ends in key", "deploy_key=", 12),
  shaped("short value assigned to a name that ends in key", "x-key=", 13, "", 5),
  shaped("token flag", "--token ", 14),
  shaped("password flag with an equal sign", "--password=", 15),
  shaped("quoted api key flag", '--api-key "', 16, '"'),
  shaped("password in an address", "https://user:", 17, "@host.example/path"),
];

const pem = (name: string, label: string, seed: number): SecretCase => {
  const lines = [invented(24, seed), invented(24, seed + 1)];
  return { name, intro: `-----BEGIN ${label}PRIVATE KEY-----\n`, value: lines.join("\n"), close: `\n-----END ${label}PRIVATE KEY-----`, marks: lines };
};

/** Secrets known by their own shape: one per key pattern of shared/redact.ts, and a private key block. */
export const SHAPED: SecretCase[] = [
  shaped("desktop credential", "omd_", 20, "", 43),
  shaped("bridge token", "sgx_brg_", 21, "", 43),
  shaped("sk key", "sk-ant-", 22),
  shaped("sk live key", "sk_live_", 23),
  shaped("rk test key", "rk_test_", 24),
  shaped("xai key", "xai-", 25),
  shaped("gsk key", "gsk_", 26, "", 40),
  shaped("csk key", "csk-", 27, "", 32),
  shaped("model api key", "LLM|123456|", 28),
  shaped("hf key", "hf_", 29, "", 30),
  shaped("package index token", "pypi-AgE", 30, "", 82),
  shaped("ghp token", "ghp_", 31),
  shaped("fine grained token", "github_pat_", 32),
  shaped("xoxb token", "xoxb-", 33),
  shaped("xapp token", "xapp-1-", 34),
  shaped("glpat token", "glpat-", 35),
  shaped("access key id", "AKIA", 36, "", 16),
  shaped("AIza key", "AIza", 37, "", 30),
  shaped("npm token", "npm_", 38),
  shaped("webhook secret", "whsec_", 39),
  shaped("ntn token", "ntn_", 40, "", 46),
  shaped("pplx key", "pplx-", 41, "", 48),
  { name: "SG key", intro: "SG.", value: `${invented(22, 42)}.${invented(43, 43)}`, close: "", marks: [invented(22, 42), invented(43, 43)] },
  { name: "three part token", intro: "eyJ", value: `${invented(12, 44)}.${invented(12, 45)}.${invented(12, 46)}`, close: "", marks: [invented(12, 44), invented(12, 45), invented(12, 46)] },
  pem("private key block", "RSA ", 47),
  pem("private key block with no label", "", 49),
];

/** Secrets known by value. */
export const REGISTERED: SecretCase[] = [
  { name: "registered value", intro: "", value: REGISTERED_WORD, close: "", marks: [REGISTERED_WORD], registered: true },
  { name: "registered value of several words", intro: "", value: REGISTERED_WORDS, close: "", marks: [REGISTERED_WORDS], registered: true },
  { name: "registered value after an introducer", intro: "password: ", value: REGISTERED_WORD, close: "", marks: [REGISTERED_WORD], registered: true },
  (() => {
    const encoded = Buffer.from(REGISTERED_WORD, "utf8").toString("base64");
    return { name: "encoding of a registered value", intro: "", value: encoded, close: "", marks: [encoded], registered: true };
  })(),
];

export const ALL_CASES: SecretCase[] = [...INTRODUCED, ...SHAPED, ...REGISTERED];

export const LEAD = "ok so ";
export const TAIL = " then more words follow here.";

/** The message of a case, and where its value starts. */
export function messageOf(kind: SecretCase, lead = LEAD, tail = TAIL): { text: string; valueAt: number } {
  return { text: lead + kind.intro + kind.value + kind.close + tail, valueAt: lead.length + kind.intro.length };
}

/** A cut strictly inside the value, so the secret is open on both sides of it. */
export function cutInsideValue(kind: SecretCase, valueAt: number): number {
  const at = valueAt + Math.max(1, Math.floor(kind.value.length / 2));
  if (at <= valueAt || at >= valueAt + kind.value.length) throw new Error(`${kind.name}: cut is not inside the value`);
  return at;
}

/** `text` cut at the given positions (each from 0 to its length: a cut at an end gives an empty piece). */
export function cutAt(text: string, cuts: number[]): string[] {
  const pieces: string[] = [];
  let from = 0;
  for (const cut of cuts) {
    pieces.push(text.slice(from, cut));
    from = cut;
  }
  pieces.push(text.slice(from));
  return pieces;
}

const WINDOW = 4;

/** The first part of a mark the log shows: any four characters in a row of it. Undefined when it shows none, so a
 * value written one half at a time is caught as surely as one written whole. */
export function shown(log: string, marks: string[]): string | undefined {
  for (const mark of marks) {
    for (let at = 0; at + WINDOW <= mark.length; at++) {
      const part = mark.slice(at, at + WINDOW);
      if (log.includes(part)) return part;
    }
  }
  return undefined;
}

const ANY_MASK = /(«redacted \d+ chars»|••••••|\[credential\])/;
const SIZED_MASK = /^«redacted (\d+) chars»$/;

/** Whether `log` is `text` with some parts replaced by masks and nothing else: nothing dropped, nothing moved, each
 * sized mask standing for exactly that many characters. */
export function accountsFor(log: string, text: string): boolean {
  const source = log.split(ANY_MASK).map((part, index) => {
    if (index % 2 === 0) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const sized = SIZED_MASK.exec(part);
    return sized ? `[\\s\\S]{${sized[1]}}` : "[\\s\\S]+?";
  }).join("");
  return new RegExp(`^${source}$`).test(text);
}
