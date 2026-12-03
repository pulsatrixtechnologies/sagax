import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_ICON_MANIFEST, createAppIconStore } from "../electron/app-icon.mjs";
import { LEGACY_USER_DATA_FOLDER, USER_DATA_FOLDER } from "../electron/user-data-location.mjs";
import dockTile from "./mac-dock-tile.cjs";

const require = createRequire(import.meta.url);
const sign = require("./mac-sign.cjs").default;
const root = path.join(import.meta.dirname, "..");
const clang = (...args) => execFileSync("/usr/bin/xcrun", ["clang", ...args]);
const codesign = (...args) => execFileSync("/usr/bin/codesign", args);
const plist = (file, key) => execFileSync("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", file], { encoding: "utf8" }).trim();

describe.skipIf(process.platform !== "darwin")("packaged macOS Dock tile plugin", () => {
  let temporary;
  let app;
  let plugin;
  let probe;

  beforeAll(async () => {
    temporary = mkdtempSync(path.join(os.tmpdir(), "sagax-dock-tile-"));
    app = path.join(temporary, "Fixture.app");
    const contents = path.join(app, "Contents");
    mkdirSync(path.join(contents, "MacOS"), { recursive: true });
    writeFileSync(path.join(contents, "Info.plist"), `
      <plist version="1.0"><dict>
        <key>CFBundleIdentifier</key><string>com.example.fixture</string>
        <key>CFBundleExecutable</key><string>Fixture</string>
        <key>CFBundlePackageType</key><string>APPL</string>
      </dict></plist>
    `);
    const source = path.join(temporary, "probe.m");
    writeFileSync(source, `
      #import <AppKit/AppKit.h>
      #import <objc/runtime.h>

      @protocol DockIconReader
      + (NSImage *)savedIconInApplicationSupport:(NSURL *)directory;
      @end

      int main(int argc, const char *argv[]) {
          @autoreleasepool {
              if (argc != 3) return 1;
              NSBundle *bundle = [NSBundle bundleWithPath:@(argv[1])];
              NSError *error = nil;
              if (![bundle loadAndReturnError:&error]) {
                  fprintf(stderr, "%s\\n", error.localizedFailureReason.UTF8String);
                  return 2;
              }
              Class<DockIconReader> reader = (Class<DockIconReader>)bundle.principalClass;
              if (!reader || !class_conformsToProtocol(reader, @protocol(NSDockTilePlugIn))) return 2;
              NSImage *image = [reader savedIconInApplicationSupport:[NSURL fileURLWithPath:@(argv[2])]];
              printf("%.0f", image ? image.size.width : 0);
          }
          return 0;
      }
    `);
    probe = path.join(temporary, "probe");
    clang("-fobjc-arc", "-framework", "AppKit", source, "-o", probe);
    copyFileSync(probe, path.join(contents, "MacOS", "Fixture"));
    plugin = await dockTile.buildMacDockTile(app);
  }, 30_000);

  afterAll(() => {
    if (temporary) rmSync(temporary, { recursive: true, force: true });
  });

  function readIcon(support) {
    return Number(execFileSync(probe, [plugin, support], { encoding: "utf8" }));
  }

  const png = (name) => readFileSync(path.join(root, "build", name));
  function saveIcon(store) {
    return store.save({
      id: "character:owl",
      images: [
        { size: 32, png: png("icon.iconset/icon_32x32.png") },
        { size: 1024, png: png("icon-1024.png") },
      ],
    });
  }

  it("registers a universal plugin and seals it with the app via the release sign hook", async () => {
    expect(plist(path.join(app, "Contents", "Info.plist"), "NSDockTilePlugIn")).toBe(path.basename(plugin));
    const pluginContents = path.join(plugin, "Contents");
    const executable = plist(path.join(pluginContents, "Info.plist"), "CFBundleExecutable");
    const slices = execFileSync("/usr/bin/lipo", ["-archs", path.join(pluginContents, "MacOS", executable)], {
      encoding: "utf8",
    }).trim().split(/\s+/);
    expect(slices.sort()).toEqual(["arm64", "x86_64"]);

    // electron-builder supplies this exclusion; the hook must sign the plugin
    // bundle explicitly even though its contents already have an ad-hoc stamp.
    const optionsForFile = () => ({ hardenedRuntime: true, timestamp: "none" });
    await sign({
      app, identity: "-", identityValidation: false, preAutoEntitlements: false, optionsForFile,
      ignore: (file) => file.startsWith(path.join(app, "Contents", "PlugIns")),
    });
    codesign("--verify", "--strict", "--verbose=2", plugin);
    codesign("--verify", "--deep", "--strict", "--verbose=2", app);
    const details = execFileSync("/usr/bin/codesign", ["-d", "--entitlements", ":-", plugin], { stdio: ["ignore", "pipe", "ignore"] });
    expect(details.toString()).not.toContain("com.apple.security");
  }, 30_000);

  it("reads the largest usable PNG from the desktop store, including resets", () => {
    const support = path.join(temporary, "current");
    const store = createAppIconStore(path.join(support, USER_DATA_FOLDER));
    expect(readIcon(support)).toBe(0);
    const saved = saveIcon(store);
    expect(readIcon(support)).toBe(1024);
    writeFileSync(saved.png, "invalid PNG");
    expect(readIcon(support)).toBe(32);
    store.clear();
    expect(readIcon(support)).toBe(0);
  });

  it("reads an existing legacy store until the current profile exists", () => {
    const support = path.join(temporary, "migration");
    saveIcon(createAppIconStore(path.join(support, LEGACY_USER_DATA_FOLDER)));
    expect(readIcon(support)).toBe(1024);
    mkdirSync(path.join(support, USER_DATA_FOLDER));
    expect(readIcon(support)).toBe(0);
  });

  it("rejects a malformed manifest, path traversal and linked PNGs", () => {
    const support = path.join(temporary, "invalid");
    const store = createAppIconStore(path.join(support, USER_DATA_FOLDER));
    const saved = saveIcon(store);
    const manifest = path.join(store.dir, APP_ICON_MANIFEST);
    writeFileSync(manifest, "{");
    expect(readIcon(support)).toBe(0);
    const outside = path.join(temporary, "icon-1024.png");
    writeFileSync(outside, png("icon-1024.png"));
    rmSync(saved.png);
    symlinkSync(outside, saved.png);
    writeFileSync(manifest, JSON.stringify({ id: "demo", files: ["../../../icon-1024.png", "icon-1024.png"] }));
    expect(readIcon(support)).toBe(0);
  });
});
