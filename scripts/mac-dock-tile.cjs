const { execFile } = require("node:child_process");
const { mkdir } = require("node:fs/promises");
const path = require("node:path");
const { promisify } = require("node:util");

const run = promisify(execFile);
const pluginName = "SagaxDockTile.docktileplugin";
const dockTilePath = (app) => path.join(app, "Contents", "PlugIns", pluginName);

async function buildMacDockTile(app) {
  const { APP_ICON_DIRECTORY, APP_ICON_MANIFEST, APP_ICON_ID, APP_ICON_SIZES } = await import("../electron/app-icon.mjs");
  const { USER_DATA_FOLDER, LEGACY_USER_DATA_FOLDER } = await import("../electron/user-data-location.mjs");
  const appInfo = path.join(app, "Contents", "Info.plist");
  const plugin = dockTilePath(app);
  const contents = path.join(plugin, "Contents");
  const binaryDir = path.join(contents, "MacOS");
  const plist = path.join(contents, "Info.plist");
  const executable = "SagaxDockTile";
  const { stdout: bundleId } = await run("/usr/bin/plutil", ["-extract", "CFBundleIdentifier", "raw", "-o", "-", appInfo]);
  await mkdir(binaryDir, { recursive: true });
  await run("/usr/bin/plutil", ["-create", "xml1", plist]);
  const strings = {
    CFBundleIdentifier: `${bundleId.trim()}.dock-tile`,
    CFBundleExecutable: executable,
    CFBundleName: executable,
    CFBundlePackageType: "BNDL",
    CFBundleVersion: "1",
    NSPrincipalClass: executable,
    SagaxUserDataFolder: USER_DATA_FOLDER,
    SagaxLegacyUserDataFolder: LEGACY_USER_DATA_FOLDER,
    SagaxAppIconDirectory: APP_ICON_DIRECTORY,
    SagaxAppIconManifest: APP_ICON_MANIFEST,
    SagaxAppIconIdPattern: APP_ICON_ID.source,
  };
  for (const [key, value] of Object.entries(strings)) {
    await run("/usr/bin/plutil", ["-insert", key, "-string", value, plist]);
  }
  await run("/usr/bin/plutil", ["-insert", "SagaxAppIconSizes", "-json", JSON.stringify([...APP_ICON_SIZES].reverse()), plist]);
  // The host is a system process. Its architecture can differ from the
  // packaged Electron binary when the latter runs under Rosetta.
  await run("/usr/bin/xcrun", [
    "clang", "-bundle", "-fobjc-arc", "-Wall", "-Wextra", "-Werror",
    "-arch", "arm64", "-arch", "x86_64", "-mmacosx-version-min=11.0",
    "-framework", "AppKit", "-framework", "ImageIO",
    path.join(__dirname, "..", "build", "dock-tile", "DockTile.m"),
    "-o", path.join(binaryDir, executable),
  ]);
  await run("/usr/bin/codesign", ["--force", "--sign", "-", plugin]);
  await run("/usr/bin/plutil", ["-replace", "NSDockTilePlugIn", "-string", pluginName, appInfo]);
  return plugin;
}

module.exports = { buildMacDockTile, dockTilePath };
