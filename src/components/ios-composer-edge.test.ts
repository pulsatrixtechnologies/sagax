// The iPad composer pill's one subtle line (DesktopComposerPill.edgeAlpha in
// ios/App/Desktop/DesktopComposer.swift) follows the Mac's tokens:
// --menu-hairline (10 % of the ink, 12 % on light skins) and
// --composer-focus-alpha-step (+0.10 dark, -0.07 light) in src/styles.css.
// [D-20261209-031] [M-20261209-044]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..");
const css = readFileSync(join(root, "src/styles.css"), "utf8");
const swift = readFileSync(join(root, "ios/App/Desktop/DesktopComposer.swift"), "utf8");

describe("iPad composer edge", () => {
  it("uses the Mac's hairline and focus step", () => {
    expect(css).toContain("--menu-hairline: color-mix(in srgb, var(--color-ink) 10%, transparent);");
    expect(css).toContain("--menu-hairline: color-mix(in srgb, var(--color-ink) 12%, transparent);");
    expect(css).toContain("--composer-focus-alpha-step: 0.10;");
    expect(css).toContain("--composer-focus-alpha-step: -0.07;");
    expect(swift).toContain("let rest = dark ? 0.10 : 0.12");
    expect(swift).toContain("return rest + (dark ? 0.10 : -0.07)");
  });
});
