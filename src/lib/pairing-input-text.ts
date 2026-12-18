// What a pairing box says about a refused input, in the person's language
// (upstream 4760): the kind of thing pasted instead of a pairing code
// (shared/pairing-code.ts), and the clock time a locked device may try again.
import type { PairingInputProblem } from "../../shared/pairing-code";
import { activeLocale, t } from "./i18n";

const PROBLEM_KEYS = {
  email_code: "pairing.input.emailCode",
  six_digits: "pairing.input.sixDigits",
  script_key: "pairing.input.scriptKey",
  incomplete: "pairing.input.incomplete",
} as const;

export function pairingInputProblemText(problem: PairingInputProblem): string {
  return t(PROBLEM_KEYS[problem]);
}

/** "Try again at 10:42", on this device's clock. */
export function pairingLockedText(retryAt: number): string {
  const time = new Date(retryAt).toLocaleTimeString(activeLocale(), { hour: "numeric", minute: "2-digit" });
  return t("pairing.locked", { time });
}

/** The localized text for a server's named refusal (`code`), or null. */
export function pairingRefusalText(code: unknown, retryAt: unknown): string | null {
  if (code === "pairing_locked" && typeof retryAt === "number" && Number.isFinite(retryAt)) return pairingLockedText(retryAt);
  if (code === "pairing_input_email_code") return pairingInputProblemText("email_code");
  if (code === "pairing_input_six_digits") return pairingInputProblemText("six_digits");
  if (code === "pairing_input_script_key") return pairingInputProblemText("script_key");
  return null;
}
