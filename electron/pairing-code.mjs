// The one pairing code, and the one reader of what someone typed or pasted
// where a pairing code is asked for (upstream 4760). A server has always
// issued this code; the phone link (the desktop's companion) issues it too,
// beside the six digits that phone apps already installed still type.
//
// Plain JavaScript under electron/ so every build imports this same file:
// Electron main (desktop-companion-client.mjs), the server and the renderer
// (through shared/pairing-code.ts, which only re-exports it), like
// private-network-host.cjs. Types: pairing-code.d.mts.
//
// The code is 12 symbols from a 32-symbol alphabet with no 0/O/1/I (60 bits),
// written XXXX-XXXX-XXXX. The reader names the other things people paste in
// that box, so the screen can say what went wrong instead of "wrong code":
// the eight-digit code a sign-in email sends, the six digits a computer
// shows for phones, and a script's key (a session or device token).
//
// Copies exist only where this file cannot be imported at run time:
// companion/src/pairing-code.ts (the sidecar's build stops at companion/src),
// pinned to this rule by companion/test/pairing-code.test.ts; and the phone
// apps' readers of a server's code (ios CompanionCore Client.swift and
// android Connection.kt normalizedServerCode), whose alphabet and length
// shared/pairing-code.test.ts pins to this file, while their own tests pin how
// they read a typed code.

export const PAIRING_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const PAIRING_CODE_LENGTH = 12;

/** The QR's high-entropy credential, which is matched byte for byte. */
const PAIRING_CREDENTIAL = /^(?:sgx|omb)_pair_[A-Za-z0-9_-]{43}$/;
/** A session token (`sgx_sess_…`, what a script authenticates with) or a
 * companion device token (`omb_…`): a secret to keep, never a pairing code. */
const SCRIPT_KEY = /^(?:sgx|omb)_(?:sess_)?[A-Za-z0-9_-]{43}$/;

/** Accept what a human typed: dashes, spaces, lowercase, lookalikes. */
export function normalizePairingCode(input) {
  return String(input ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .replace(/0/g, "O")
    .replace(/1/g, "I");
}

/** XXXX-XXXX-XXXX, easier to read out loud. */
export function formatPairingCode(code) {
  return code.match(/.{1,4}/g)?.join("-") ?? code;
}

/** 12 symbols, rejection-sampled so every symbol is equally likely. */
export function generatePairingCode(randomBytes = (length) => crypto.getRandomValues(new Uint8Array(length))) {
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

/** What the box holds once read: see PairingInput in pairing-code.d.mts. */
export function readPairingInput(raw) {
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
export function serverPairingInputProblem(raw) {
  const read = readPairingInput(raw);
  if (read.kind === "code" || read.kind === "credential") return null;
  return read.kind;
}

/** What another computer's phone link takes in its code box: its 12-character
 * code or the six digits a computer shows for phones, normalized; otherwise why
 * not (a pasted QR credential is not typed there: incomplete). The settings
 * page and Electron main both read the box with this. */
export function readCompanionPairingInput(raw) {
  const read = readPairingInput(raw);
  if (read.kind === "code" || read.kind === "six_digits") return { code: read.code };
  return { problem: read.kind === "credential" ? "incomplete" : read.kind };
}
