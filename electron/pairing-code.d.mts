/** 32 symbols: digits and capitals without 0, O, 1 and I. */
export declare const PAIRING_CODE_ALPHABET: string;
export declare const PAIRING_CODE_LENGTH: number;

/** What the box holds once read. `code` is normalized; `six_digits` is what a
 * computer shows for phones, which only a computer's phone link accepts;
 * `credential` is the QR's, kept verbatim. The rest are named refusals. */
export type PairingInput =
  | { kind: "code"; code: string }
  | { kind: "six_digits"; code: string }
  | { kind: "credential"; credential: string }
  | { kind: "email_code" }
  | { kind: "script_key" }
  | { kind: "incomplete" };

export type PairingInputProblem = "email_code" | "six_digits" | "script_key" | "incomplete";

/** Accept what a human typed: dashes, spaces, lowercase, lookalikes. */
export declare function normalizePairingCode(input: string): string;
/** XXXX-XXXX-XXXX, easier to read out loud. */
export declare function formatPairingCode(code: string): string;
/** 12 symbols, rejection-sampled so every symbol is equally likely. */
export declare function generatePairingCode(randomBytes?: (length: number) => Uint8Array): string;
export declare function readPairingInput(raw: string): PairingInput;
/** Why a server's box cannot take this input, or null when it can. */
export declare function serverPairingInputProblem(raw: string): PairingInputProblem | null;
/** What another computer's phone link takes: its 12-character code or the six
 * digits, normalized; otherwise why not. */
export declare function readCompanionPairingInput(raw: string): { code: string; problem?: undefined } | { code?: undefined; problem: PairingInputProblem };
