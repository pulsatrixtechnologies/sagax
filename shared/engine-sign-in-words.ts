import en from "../src/locales/en.json" with { type: "json" };

const keys = {
  vibe: "chat.error.engineSignIn.vibe",
  kiro: "chat.error.engineSignIn.kiro",
  minimaxCode: "chat.error.engineSignIn.minimaxCode",
  commandCode: "chat.error.engineSignIn.commandCode",
} as const;

export const ENGINE_SIGN_IN_NOTES = {
  vibe: en[keys.vibe],
  kiro: en[keys.kiro],
  minimaxCode: en[keys.minimaxCode],
  commandCode: en[keys.commandCode],
};

export function engineSignInKey(text: string): typeof keys[keyof typeof keys] | undefined {
  const words = text.trim();
  return Object.values(keys).find((key) => en[key] === words);
}
