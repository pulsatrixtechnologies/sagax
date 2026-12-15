import { afterEach, describe, expect, it } from "vitest";

import { setLocale } from "./i18n";
import { pairingLockedText, pairingRefusalText } from "./pairing-input-text";

afterEach(() => setLocale("en"));

describe("pairing refusals in the person's language (upstream 4760)", () => {
  it("says the clock time a locked device may try again", () => {
    const retryAt = new Date(2026, 11, 15, 15, 42).getTime();
    expect(pairingLockedText(retryAt).replace(/\s/g, " ")).toBe("Too many wrong codes from this device. Try again at 3:42 PM.");
    setLocale("fr");
    expect(pairingRefusalText("pairing_locked", retryAt)?.replace(/\s/g, " ")).toBe("Trop de codes erronés depuis cet appareil. Réessaie à 15:42.");
  });

  it("names what was pasted instead of a pairing code", () => {
    expect(pairingRefusalText("pairing_input_email_code", undefined)).toBe("This is the code from a sign-in email, not a pairing code.");
    expect(pairingRefusalText("pairing_input_six_digits", undefined)).toMatch(/^Six digits/);
    // current computers still show six digits for phones: never "an older computer's"
    expect(pairingRefusalText("pairing_input_six_digits", undefined)).not.toMatch(/older/i);
    expect(pairingRefusalText("pairing_input_script_key", undefined)).toMatch(/key for scripts/);
    expect(pairingRefusalText("server_restarted", undefined)).toBeNull();
    expect(pairingRefusalText("pairing_locked", undefined)).toBeNull();
  });
});
