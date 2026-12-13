import { expect, it } from "vitest";
import { localizedEngineCliReason } from "./engine-cli-reason";
import { activeLocale, loadLocale } from "./i18n";

it("keeps unknown diagnostics and translates CLI parameters in French", async () => {
  const previous = activeLocale();
  try {
    await loadLocale("fr");
    expect(localizedEngineCliReason("fallback", undefined)).toBe("fallback");
    expect(localizedEngineCliReason("fallback", { code: "future" as never, params: {} })).toBe("fallback");
    expect(localizedEngineCliReason("", { code: "cli-version-timeout", params: { cli: "orchard", seconds: 13 } }))
      .toContain("de `orchard` a dépassé 13 secondes");
    expect(localizedEngineCliReason("", { code: "cli-test-exit-error", params: { cli: "orchard", exitCode: "19", detail: "fixture" } }))
      .toContain("l’erreur 19 pendant la vérification de sa version. fixture");
  } finally {
    await loadLocale(previous);
  }
});
