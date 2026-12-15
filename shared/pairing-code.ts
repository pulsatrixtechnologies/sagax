// The pairing code rule and the reader of a pairing box live in one plain
// JavaScript module, electron/pairing-code.mjs, so Electron main imports the
// very same file as the server and the renderer (upstream 4760). This file
// only re-exports it under its shared/ name.
export {
  formatPairingCode,
  generatePairingCode,
  normalizePairingCode,
  PAIRING_CODE_ALPHABET,
  PAIRING_CODE_LENGTH,
  readCompanionPairingInput,
  readPairingInput,
  serverPairingInputProblem,
} from "../electron/pairing-code.mjs";
export type { PairingInput, PairingInputProblem } from "../electron/pairing-code.mjs";
