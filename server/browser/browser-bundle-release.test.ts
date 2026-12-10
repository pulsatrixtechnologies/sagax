// Unit tests for the browser bundle spec and paths. These pin the relationship
// between the fields browserBundleSpec and browserBundlePaths build: which
// target keeps its name, when the executable carries .exe, and where the four
// bundle paths land under the bundle directory.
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

  it("rejects an unknown target", () => {
    expect(() => browserBundleSpec("plan9-x64" as never)).toThrow(
      /Unsupported desktop browser target/,
    );
  });

  it("rejects a name inherited from Object", () => {
    // "toString" is not an own key of the assets table, so it must not pass.
    expect(() => browserBundleSpec("toString")).toThrow(
      /Unsupported desktop browser target/,
    );
  });
});

describe("browserBundlePaths", () => {
  it("places manifest, engine, chrome and licenses under the bundle directory", () => {
    const paths = browserBundlePaths("/b", "linux-x64");
    expect(paths.directory).toBe("/b");
    expect(paths.manifest).toBe(join("/b", "manifest.json"));
    expect(paths.engine).toBe(join("/b", browserBundleSpec("linux-x64").engine.executable));
    expect(paths.chrome).toBe(join("/b", browserBundleSpec("linux-x64").chrome.executable));
    expect(paths.licenses).toBe(join("/b", "licenses"));
  });
});