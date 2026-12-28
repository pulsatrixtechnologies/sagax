// The Windows install's identity and shortcut rules (electron-builder.yml,
// build/installer.nsh). An update must find the install it replaces: if the
// AppUserModelId, the executable, the per-user folder or the shortcut name
// moved, the update would leave the old shortcuts and taskbar pins pointing
// at nothing (2026-10-19, a Windows report of lost shortcut icons).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse } from "yaml";

const root = new URL("../", import.meta.url);
const config = parse(readFileSync(new URL("electron-builder.yml", root), "utf8"));
const pkg = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
const include = readFileSync(new URL("build/installer.nsh", root), "utf8");

test("the install keeps its identity across updates", () => {
  assert.equal(config.appId, "com.openmausbot.app", "AppUserModelId of every shortcut and pin");
  assert.equal(config.productName, "Sagax", "Sagax.exe, the shortcuts' target");
  assert.equal(pkg.name, "openmausbot", "per-user folder %LOCALAPPDATA%\\Programs\\openmausbot");
  assert.equal(config.executableName, undefined, "a top-level executableName would rename Sagax.exe");
  assert.equal(config.win?.executableName, undefined);
  assert.ok(config.win.target.some((target) => target.target === "nsis"));
});

test("one-click, per user, shortcuts made once and kept by updates", () => {
  const nsis = config.nsis;
  assert.equal(nsis.oneClick, true);
  assert.equal(nsis.perMachine, false);
  assert.equal(nsis.allowToChangeInstallationDirectory, false,
    "with it, an update would not try to keep the shortcuts (setIsTryToKeepShortcuts)");
  // true: created on install, kept as the person left them on update.
  // "always" would bring back a shortcut the person deleted.
  assert.equal(nsis.createDesktopShortcut, true);
  assert.equal(nsis.createStartMenuShortcut, true);
  assert.equal(nsis.shortcutName, "Pulsatrix Sagax");
  assert.equal(nsis.runAfterFinish, true, "Sagax opens again after the installer");
  assert.equal(nsis.deleteAppDataOnUninstall ?? false, false, "an update never touches the person's data");
  assert.equal(nsis.include, "build/installer.nsh");
});

test("the installer include never deletes or recreates a shortcut", () => {
  assert.match(include, /!macro customInstall[\s\S]*!macroend/);
  assert.match(include, /SHChangeNotify\(i 0x08000000/);
  for (const forbidden of [/\bDelete\b/, /CreateShortCut/i, /RMDir/i, /customRemoveFiles/]) {
    assert.doesNotMatch(include, forbidden);
  }
});

test("the installer waits a bounded time for this app to close, not for any window", () => {
  // electron-builder's own check names a process by executable name alone:
  // another build's Sagax.exe, or a folder this install never used, would hold
  // the update. Ours matches the running process to a real file, by volume and
  // file index, in the install and the registered folders.
  assert.match(include, /!macro customCheckAppRunning[\s\S]*!macroend/);
  const wait = /!macro customCheckAppRunning([\s\S]*?)!macroend/.exec(include)?.[1] ?? "";
  // Bounded: 30 s from the first look, then the person is asked, never a hang.
  assert.match(wait, /GetTickCount\(\) i\.r6/);
  assert.match(wait, /IntCmpU \$5 30000 omb_free omb_snapshot omb_free/);
  assert.match(wait, /WaitForSingleObject\(p r7, i r5\)/);
  // By file identity, not by name: two paths, one executable.
  assert.match(wait, /!insertmacro ombFileId/);
  assert.match(include, /!macro ombFileId[\s\S]*GetFileInformationByHandle[\s\S]*!macroend/);
  assert.match(wait, /!insertmacro ombCheckDirectory \$INSTDIR/);
  // Retry, and a silent install cancels instead of asking.
  assert.match(wait, /MessageBox MB_RETRYCANCEL[\s\S]*IDRETRY omb_check/);
  assert.match(wait, /IfSilent omb_cancel/);
});

test("a Windows uninstall cleans the coding hooks and an update leaves them in place", () => {
  const cleanup = /!macro customUnInstall\n([\s\S]*?)!macroend/.exec(include)?.[1] ?? "";
  assert.match(cleanup, /\$\{ifNot\} \$\{isUpdated\}[\s\S]*ExecWait[^\n]+uninstall-cli\.mjs[\s\S]*\$\{endIf\}/);
  assert.match(cleanup, /ELECTRON_RUN_AS_NODE/);
  // The uninstaller is built apart from the installer: $appExe is set only by
  // the install section, so NSIS rejects it here as an unknown variable and the
  // Windows build stops. The executable comes from the build's own constant.
  assert.doesNotMatch(cleanup, /\$appExe/);
  assert.match(cleanup, /"\$INSTDIR\\\$\{APP_EXECUTABLE_FILENAME\}"/);
});

test("Windows publishes no publisherName while the installer is unsigned", () => {
  // electron-updater rejects every update whose signature does not match it.
  assert.equal(config.win?.publisherName, undefined);
  assert.equal(config.win?.signtoolOptions?.publisherName, undefined);
});

test("the installer grants the application package rights Electron needs to read the install folder", () => {
  // Electron 43 and later abort at launch (STATUS_BREAKPOINT, no window and
  // no log) when the install folder has an AppContainer package SID and no
  // ALL APPLICATION PACKAGES entry. Some Windows 11 images never inherit
  // that entry into a per-user install. Every install and every update
  // re-runs this macro, so the grant repairs the folder each time.
  const install = /!macro customInstall\n([\s\S]*?)!macroend/.exec(include)?.[1] ?? "";
  assert.match(
    install,
    /nsExec::ExecToLog '"\$SYSDIR\\icacls\.exe" "\$INSTDIR" \/grant \*S-1-15-2-1:\(OI\)\(CI\)\(RX\) \/T \/C'/,
  );
  assert.match(
    install,
    /nsExec::ExecToLog '"\$SYSDIR\\icacls\.exe" "\$INSTDIR" \/grant \*S-1-15-2-2:\(OI\)\(CI\)\(RX\) \/T \/C'/,
  );
  // A bare name would run an icacls.exe planted next to the installer.
  assert.deepEqual(install.match(/icacls(?:\.exe)?/g), ["icacls.exe", "icacls.exe"]);
});
