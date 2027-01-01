import en from "../src/locales/en.json" with { type: "json" };

const keys = {
  vibe: "chat.error.engineSignIn.vibe",
  kiro: "chat.error.engineSignIn.kiro",
  minimaxCode: "chat.error.engineSignIn.minimaxCode",
  qoder: "chat.error.engineSignIn.qoder",
  commandCode: "chat.error.engineSignIn.commandCode",
  devin: "chat.error.engineSignIn.devin",
} as const;

export const ENGINE_SIGN_IN_NOTES = {
  vibe: en[keys.vibe],
  kiro: en[keys.kiro],
  minimaxCode: en[keys.minimaxCode],
  qoder: en[keys.qoder],
  commandCode: en[keys.commandCode],
  devin: en[keys.devin],
};

export function engineSignInKey(text: string): typeof keys[keyof typeof keys] | undefined {
  const words = text.trim();
  return Object.values(keys).find((key) => en[key] === words);
}

export const MINIMAX_PENDING = en["engineSetup.minimax.pending"];
export const MINIMAX_UPDATE_REQUIRED = en["engineSetup.minimax.update"];
export const MINIMAX_SIGN_IN_FAILED = "MiniMax Code sign-in did not finish. Start sign-in again for a new code.";
