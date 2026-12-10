// The floating waiting card keeps a minimum height and a solid fallback
// where backdrop-filter is missing (M-20261209-025).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("the waiting card overlay styles", () => {
  it("keeps an 8rem minimum height", () => {
    expect(read("./Composer.tsx-parts/ComposerWaitingOverlay.tsx")).toContain("max-h-[max(8rem,calc(100cqh_-_100%_-_6rem))]");
  });

  it("has a fallback block where backdrop-filter is unsupported", () => {
    const css = read("../styles.css");
    const block = css.slice(css.indexOf("@supports not (backdrop-filter: blur(1px))"));
    expect(css).toContain("@supports not (backdrop-filter: blur(1px))");
    expect(block).toContain("data-composer-waiting-overlay");
    expect(block).toContain("bg-app/95");
  });
});
