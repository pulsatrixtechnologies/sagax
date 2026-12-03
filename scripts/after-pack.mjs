import { chmod, lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { LICENSE_FILES } from "./cua-linux-release.mjs";
import {
  executableTarget,
  verifyCloudflaredExecutable,
} from "./prepare-cloudflared.mjs";
import { tailcatExecutableTarget, verifyTailcatExecutable } from "./prepare-tailcat.mjs";
import { fileURLToPath } from "node:url";
import { verifyBrowserBundle } from "./prepare-browser.mjs";
import { verifyWindowsNatives } from "./verify/release/verify-win-natives.mjs";
import { isVendorExecutable, signFile, signingConfig } from "./win-trusted-signing.mjs";
import { pinnedDuckdbVersion, pinnedResvgVersion, verifyDuckdbTree } from "./prepare-duckdb.mjs";
import dockTile from "./mac-dock-tile.cjs";
import { LIPO_ARCH, isMachO, writeThinMachO } from "./mac-thin.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

async function requireRealDirectory(directory, mode = 0o755) {
  const details = await lstat(directory);
  if (!details.isDirectory() || details.isSymbolicLink()) {
    throw new Error(`Package resource must be a real directory: ${directory}`);
  }
  if (mode !== undefined) await chmod(directory, mode);
}

async function requireRegularFile(file, mode) {
  const details = await lstat(file);
  if (!details.isFile() || details.isSymbolicLink()) {
    throw new Error(`Package resource must be a regular file: ${file}`);
  }
  if (mode !== undefined) await chmod(file, mode);
}

async function validateCloudflared(resources, platform, required) {
  const root = path.join(resources, "cloudflared");
  try {
    await lstat(root);
  } catch (error) {
    // Unit fixtures for the older CUA-only hook do not carry every packaged
    // resource. A real electron-builder context must fail closed because its
    // copier only warns when an extraResources `from` path is missing.
    if (error?.code === "ENOENT" && !required) return;
    throw error;
  }

  const unixMode = platform === "win32" ? undefined : 0o755;
  await requireRealDirectory(root, unixMode);
  const executable = path.join(root, platform === "win32" ? "cloudflared.exe" : "cloudflared");
  if (JSON.stringify(await readdir(root)) !== JSON.stringify([path.basename(executable)])) {
    throw new Error(`Unexpected entries in packaged cloudflared resource: ${root}`);
  }
  await requireRegularFile(executable, unixMode);
  const target = executableTarget(await readFile(executable));
  const allowed = {
    darwin: new Set(["darwin-arm64", "darwin-x64"]),
    linux: new Set(["linux-x64"]),
    win32: new Set(["win32-x64"]),
  }[platform];
  if (!allowed?.has(target)) {
    throw new Error(`Packaged ${platform} app contains the wrong cloudflared target: ${target}`);
  }
  verifyCloudflaredExecutable(executable, target);

  const licenses = path.join(resources, "licenses");
  await requireRealDirectory(licenses, unixMode);
  await requireRegularFile(
    path.join(licenses, "cloudflared-LICENSE.txt"),
    platform === "win32" ? undefined : 0o644,
  );
  await requireRegularFile(
    path.join(licenses, "cloudflared-README.md"),
    platform === "win32" ? undefined : 0o644,
  );
}

async function validateTailcat(resources, platform, arch, required) {
  const directory = path.join(resources, "tailcat");
  const present = await lstat(directory).then(() => true, (error) => {
    if (error?.code === "ENOENT") return false;
    throw error;
  });
  if (!present) {
    if (!required) return;
    throw new Error("Packaged app is missing the tailcat resource");
  }
  if (!arch) throw new Error(`Unsupported tailcat package architecture: ${platform}`);
  const unixMode = platform === "win32" ? undefined : 0o755;
  await requireRealDirectory(directory, unixMode);
  const executable = path.join(directory, platform === "win32" ? "tailcat.exe" : "tailcat");
  await requireRegularFile(executable, unixMode);
  const target = tailcatExecutableTarget(await readFile(executable));
  const expected = platform === "win32" ? `win32-${arch}` : platform === "darwin" ? `darwin-${arch}` : "linux-x64";
  if (target !== expected) {
    throw new Error(`Packaged ${platform} ${arch} app contains the wrong tailcat target: ${target}`);
  }
  verifyTailcatExecutable(executable, target);
  await requireRegularFile(
    path.join(resources, "licenses", "tailcat-LICENSE.txt"),
    platform === "win32" ? undefined : 0o644,
  );
}

// The DuckDB binding the server requires at runtime (server/data/engine.ts):
// the pinned packages, the native binding beside its library, and on macOS
// only this app's slice, so an Intel Mac never gets an arm64-only dylib.
async function validateDuckdb(resources, platform, arch, required) {
  const duckdb = path.join(resources, "duckdb");
  const present = await lstat(duckdb).then(() => true, (error) => {
    if (error?.code === "ENOENT") return false;
    throw error;
  });
  // Unit fixtures carry only the resources they test; a real build fails
  // closed because electron-builder only warns about a missing `from`.
  if (!present && !required) return;
  if (!arch) throw new Error(`Unsupported DuckDB package architecture: ${arch}`);
  await requireRealDirectory(duckdb, platform === "win32" ? undefined : 0o755);
  await verifyDuckdbTree(duckdb, platform, arch, pinnedDuckdbVersion(root), pinnedResvgVersion(root));
}

// Google ships macOS Platform Tools universal, and the shared top-level
// extraResources entry copies that tree into both single-arch apps. Keep only
// this app's slice, before electron-builder signs the nested code.
async function thinMacPlatformTools(resources, arch) {
  const root = path.join(resources, "android-platform-tools", "darwin");
  let entries;
  try {
    entries = await readdir(root, { recursive: true, withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  if (!arch) throw new Error("Unsupported macOS package architecture for Android Platform Tools");
  for (const entry of entries) {
    const file = path.join(entry.parentPath, entry.name);
    if (entry.isFile() && await isMachO(file)) await writeThinMachO(file, file, LIPO_ARCH[arch]);
  }
}

/** Our .exe files under resources/ that electron-builder does not sign itself. */
async function signLooseWindowsExecutables(resources) {
  const config = signingConfig();
  const visit = async (directory) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        // app.asar.unpacked is signed by electron-builder.
        if (entry.name !== "app.asar.unpacked") await visit(file);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".exe")) {
        // electron-builder signs its own elevate.exe through the sign hook.
        if (isVendorExecutable(file) || file === path.join(resources, "elevate.exe")) continue;
        signFile(file, config);
        console.log(`  • trusted signing  signed  file=${entry.name}`);
      }
    }
  };
  await visit(resources);
}

// electron-builder normalizes copied resource directories to 0775. That is
// unsafe for a root-owned executable path after DEB/AppImage installation, so
// repair and revalidate the exact tree after resources are copied and before
// either artifact target is assembled.
export default async function afterPack(context) {
  const resources = context.packager?.getResourcesDir?.(context.appOutDir) ?? (
    context.electronPlatformName === "darwin"
      ? path.join(context.appOutDir, "Sagax.app", "Contents", "Resources")
      : path.join(context.appOutDir, "resources")
  );
  await validateCloudflared(resources, context.electronPlatformName, Boolean(context.packager));
  const packageArch = { 1: "x64", 3: "arm64" }[context.arch];
  await validateTailcat(resources, context.electronPlatformName, packageArch, Boolean(context.packager));
  const browserRoot = path.join(resources, "browser-engine");
  const hasBrowser = await lstat(browserRoot).then(() => true, (error) => {
    if (error?.code === "ENOENT") return false;
    throw error;
  });
  const arch = { 1: "x64", 3: "arm64" }[context.arch];
  // electron-builder warns and skips missing extraResources. A real package
  // must fail here, before signing, rather than silently ship without Chrome.
  if (hasBrowser || context.packager) {
    if (!arch) throw new Error(`Unsupported desktop browser package architecture: ${context.arch}`);
    // Windows arm64 ships the x64 bundle (no arm64 build exists; x64 emulation).
    const browserArch = context.electronPlatformName === "win32" && arch === "arm64" ? "x64" : arch;
    await verifyBrowserBundle(browserRoot, `${context.electronPlatformName}-${browserArch}`);
  }

  if (context.electronPlatformName === "win32") {
    // Cross-built from macOS: a host-built or other-arch addon would only
    // fail on the user's machine, inside startup. Refuse to package it.
    const arch = { 1: "x64", 3: "arm64" }[context.arch];
    if (!arch) throw new Error(`Unsupported Windows package architecture: ${context.arch}`);
    const { problems } = await verifyWindowsNatives(context.appOutDir, arch);
    if (problems.length) {
      throw new Error(`Windows ${arch} package has binaries for the wrong target:\n  ${problems.join("\n  ")}`);
    }
    // A signed release build (package-fork.mjs): electron-builder's sign hook
    // never sees the single-file extraResources (the CUA driver executables),
    // so they are signed here, before the zip and the installer are made.
    if (process.env.SAGAX_WIN_SIGN_REQUIRED === "1") await signLooseWindowsExecutables(resources);
  }
  // Windows arm64 has no DuckDB or resvg binding to stage (prepare-duckdb):
  // that package may ship without the Data engine; every other one must not.
  const duckdbStaged = !(context.electronPlatformName === "win32" && arch === "arm64");
  await validateDuckdb(resources, context.electronPlatformName, arch, Boolean(context.packager) && duckdbStaged);
  if (context.electronPlatformName === "darwin") {
    await thinMacPlatformTools(resources, arch);
    if (context.packager) await dockTile.buildMacDockTile(path.dirname(path.dirname(resources)));
  }

  if (context.electronPlatformName !== "linux") return;

  const cuaRoot = path.join(resources, "cua-linux-x64");
  const licenses = path.join(cuaRoot, "licenses");
  for (const directory of [context.appOutDir, resources, cuaRoot, licenses]) {
    await requireRealDirectory(directory);
  }
  for (const executable of ["cua-driver", "cua-cursor-theme"]) {
    await requireRegularFile(path.join(cuaRoot, executable), 0o755);
  }
  await requireRegularFile(path.join(cuaRoot, "release.json"), 0o644);
  for (const license of LICENSE_FILES) {
    await requireRegularFile(path.join(licenses, license), 0o644);
  }
}
