// The one pairing code, and the one reader of what someone typed or pasted
// where a pairing code is asked for (upstream 4760). A server has always
// issued this code; the phone link (the desktop's companion) issues it too,
// beside the six digits that phone apps already installed still type.
//
// The code is 12 symbols from a 32-symbol alphabet with no 0/O/1/I (60 bits),
// written XXXX-XXXX-XXXX. The reader names the other things people paste in
// that box, so the screen can say what went wrong instead of "wrong code":
// the eight-digit code a sign-in email sends, the six digits an older
// computer shows, and a script's key (a session or device token).
//
// Mirrored where this file cannot be imported at run time, each copy pinned
// to this one by a test: companion/src/pairing-code.ts (the sidecar's build
// stops at companion/src), electron/desktop-companion-client.mjs (plain
// Electron JavaScript), ios CompanionCore Client.swift and android
// Connection.kt (normalizedServerCode).

export const PAIRING_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const PAIRING_CODE_LENGTH = 12;

/** The QR's high-entropy credential, which is matched byte for byte. */
const PAIRING_CREDENTIAL = /^(?:sgx|omb)_pair_[A-Za-z0-9_-]{43}$/;
/** A session token (`sgx_sess_…`, what a script authenticates with) or a
 * companion device token (`omb_…`): a secret to keep, never a pairing code. */
const SCRIPT_KEY = /^(?:sgx|omb)_(?:sess_)?[A-Za-z0-9_-]{43}$/;

/** Accept what a human typed: dashes, spaces, lowercase, lookalikes. */
export function normalizePairingCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .replace(/0/g, "O")
    .replace(/1/g, "I");
}

/** XXXX-XXXX-XXXX, easier to read out loud. */
export function formatPairingCode(code: string): string {
  return code.match(/.{1,4}/g)?.join("-") ?? code;
}

/** 12 symbols, rejection-sampled so every symbol is equally likely. */
export function generatePairingCode(randomBytes: (length: number) => Uint8Array = (length) => crypto.getRandomValues(new Uint8Array(length))): string {
  const limit = Math.floor(256 / PAIRING_CODE_ALPHABET.length) * PAIRING_CODE_ALPHABET.length;
  let code = "";
  while (code.length < PAIRING_CODE_LENGTH) {
    for (const byte of randomBytes(PAIRING_CODE_LENGTH)) {
      if (byte >= limit) continue;
      code += PAIRING_CODE_ALPHABET[byte % PAIRING_CODE_ALPHABET.length];
      if (code.length === PAIRING_CODE_LENGTH) break;
    }
  }
  return code;
}

/** What the box holds once read. `code` is normalized; `six_digits` is an
 * older computer's code, which only a computer's phone link still accepts;
 * `credential` is the QR's, kept verbatim. The rest are named refusals. */
export type PairingInput =
  | { kind: "code"; code: string }
  | { kind: "six_digits"; code: string }
  | { kind: "credential"; credential: string }
  | { kind: "email_code" }
  | { kind: "script_key" }
  | { kind: "incomplete" };

export type PairingInputProblem = "email_code" | "six_digits" | "script_key" | "incomplete";

export function readPairingInput(raw: string): PairingInput {
  const value = String(raw ?? "").trim();
  if (PAIRING_CREDENTIAL.test(value)) return { kind: "credential", credential: value };
  if (SCRIPT_KEY.test(value) || /^(?:sgx|omb)_sess_/.test(value)) return { kind: "script_key" };
  const digits = value.replace(/[\s-]/g, "");
  if (/^\d{6}$/.test(digits)) return { kind: "six_digits", code: digits };
  if (/^\d{8}$/.test(digits)) return { kind: "email_code" };
  const code = normalizePairingCode(value);
  if (code.length === PAIRING_CODE_LENGTH && [...code].every((symbol) => PAIRING_CODE_ALPHABET.includes(symbol))) {
    return { kind: "code", code };
  }
  return { kind: "incomplete" };
}

/** Why this input cannot pair where only a 12-character code or a QR
 * credential is taken (a server), or null when it can. */
export function serverPairingInputProblem(raw: string): PairingInputProblem | null {
  const read = readPairingInput(raw);
  if (read.kind === "code" || read.kind === "credential") return null;
  return read.kind;
}
