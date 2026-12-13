// Unit tests for the browser bundle spec and paths. These pin which target
// keeps its name, when the chrome executable carries .exe, and that the
// bundle directory and the licenses path stay on that directory.
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  CHROME_VERSION,
  SUPPORTED_BROWSER_TARGETS,
  browserBundlePaths,
  browserBundleSpec,
} from "./browser-bundle-release.ts";

describe("browserBundleSpec", () => {
  it.each([...SUPPORTED_BROWSER_TARGETS])(
    "keeps target %s and builds a Chrome url under schemaVersion 1",
    (target) => {
      const spec = browserBundleSpec(target);
      expect(spec.target).toBe(target);
      expect(spec.schemaVersion).toBe(1);
      expect(spec.chrome.version).toBe(CHROME_VERSION);
      expect(spec.chrome.url).toContain(CHROME_VERSION);
      expect(spec.chrome.url.endsWith(".zip")).toBe(true);
    },
  );

  it("ends the chrome executable with .exe only for win32-x64", () => {
    for (const target of SUPPORTED_BROWSER_TARGETS) {
      const spec = browserBundleSpec(target);
      const endsWithExe = spec.chrome.executable.endsWith(".exe");
      expect(endsWithExe).toBe(target === "win32-x64");
      expect(spec.engine.executable.endsWith(".exe")).toBe(target === "win32-x64");
    }
  });

  it("rejects a name inherited from Object", () => {
    // "toString" is not an own key of the assets table, so it must not pass.
    expect(() => browserBundleSpec("toString")).toThrow(
      /Unsupported desktop browser target/,
    );
  });
});

describe("browserBundlePaths", () => {
  it("keeps the bundle directory and the licenses path", () => {
    const paths = browserBundlePaths("/b", "linux-x64");
    expect(paths.directory).toBe("/b");
    expect(paths.licenses).toBe(join("/b", "licenses"));
  });
});