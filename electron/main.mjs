// First: SAGAX_* settings onto the names the code reads (legacy-names.mjs).
import "./legacy-env-boot.mjs";
import { app, autoUpdater as nativeAutoUpdater, BrowserWindow, Notification, Tray, WebContentsView, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, nativeImage, net, powerMonitor, powerSaveBlocker, safeStorage, screen, session, shell, systemPreferences, utilityProcess } from "electron";
import { createRequire } from "node:module";
import { randomBytes, randomUUID } from "node:crypto";
import { createCompanionKeepAwake, createKeepAwakeBlocker } from "./companion-keep-awake.mjs";
import { runQuiet } from "./run-quiet.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startCua, stopCua, registerCuaIpc, setCuaStateListener, currentCuaConnection } from "./cua.mjs";
import { createAgentCursorOverlay } from "./agent-cursor-overlay.mjs";
import { desktopAgentSessions } from "./agent-sessions/controller.mjs";
import { createLocalComputerGrant } from "./local-computer-grant.mjs";
import { createHostScreenLease } from "./host-screen-lease.mjs";
import { createAndroidDeviceController } from "./android-device.mjs";
import { finishSpeech, startSpeech, stopSpeech } from "./speech.mjs";
import { openBlankTerminal } from "./terminal-launch.mjs";
import { captureScreenThumbnail } from "./screen-thumbnail.mjs";
import { hasContextMenu, imageMenuItems, textMenuTarget } from "./image-menu-items.mjs";
import { pasteMenuItem } from "./paste-menu-item.mjs";
import { blockPageFrameNavigation } from "./page-frame-guard.mjs";
import { installPageFrameWatch } from "./page-frames.mjs";
import { attachUpdaterWindow, startUpdater, registerUpdaterIpc } from "./updater.mjs";
import {
  buildDiagnosticsReport,
  diagnosticsFileName,
  formatDesktopCrashRecord,
  installDesktopCrashListeners,
  readSafeLogTail,
} from "./diagnostics.mjs";
import { createScreenCaptureToBot } from "./capture-screen-to-bot.mjs";
import { CREDENTIAL_PATCH } from "./credential-patch.mjs";
import { createDesktopCrashRecorder } from "./desktop-crash-log.mjs";
import { buildLogBundle, logBundleFileName, sanitizeRendererLines } from "./log-bundle.mjs";
import { installOpenAtLogin, quietLoginHidesFirstWindow } from "./open-at-login.mjs";
import { createWindowlessLaunch, installWindowReopen } from "./windowless-launch.mjs";
import { settingsFileMenuActions } from "./settings-file-menu.mjs";
import { foldGrokVoiceCredential, grokVoiceFoldLog, migrateWorkspaceCredentials, workspaceCredentialEnv } from "./workspace-credentials.mjs";
import { flushSessionCookies } from "./session-persistence.mjs";
import { evictStartupCacheOnce } from "./startup-cache-eviction.mjs";
import { activateExistingWindow, releaseSingleInstanceLock } from "./single-instance.mjs";
import { authorizeDesktopServerBoot, bootFailureMessage, keepSlowBootChild, listeningSignal, pollServerIdentity, syncDesktopMutationToken, SERVER_BOOT_TIMEOUT_MS, SERVER_LISTENING_GRACE_MS } from "./server-boot-probe.mjs";
import { createServerSupervisor } from "./server-supervisor.mjs";
import { createBootUiHandler } from "./boot-ui.mjs";
import { forwardBootUiRequest } from "./boot-ui-forward.mjs";
import { createUiSnapshotStore } from "./ui-snapshot.mjs";
import { serverChildLaunch } from "./server-child-launch.mjs";
import { serverChildEnvironment } from "./server-child-environment.mjs";
import { buildBootErrorPage } from "./boot-error-page.mjs";
import { adoptWhenReady } from "./server-child-adoption.mjs";
import { listUserDataNames, stopUtilityServer as stopServerChild, UTILITY_SERVER_STOP_TIMEOUT_MS } from "./utility-server-stop.mjs";
import { packageUrlFromCommandLine, packageUrlFromDeepLink } from "./package-link.mjs";
import { createOrganizationEntry, ORGANIZATION_DEEP_LINK, isOrganizationDeepLink, takeOrganizationDeepLink, organizationRestartIntent, withOrganizationRestartIntent, withoutOrganizationRestartIntent } from "./organization-entry.mjs";
import { chatLinkFrom, chatLinkFromCommandLine as chatLinkInArgv } from "./chat-link.mjs";
import { mainWindowForPageLink, pageLinkFrom, pageLinkFromCommandLine, watchPageLinkOpened } from "./page-link.mjs";
import { appLauncherDirectory, createAppLaunchers, registerAppLauncherIpc } from "./app-launchers.mjs";
import { createRotatingLog } from "./log-file.mjs";
import { createOrgJoin, forgetDetail } from "./org-join.mjs";
import { createOwnerIdentitySync, organizationOrigins } from "./owner-identity.mjs";
import { createMachineWorker, readMachineIdentity } from "./machine-worker.mjs";
import { trafficLightsForSkin, windowChromeOptions } from "./window-chrome.mjs";
import { attachFullscreenPush, setWindowFullScreen, windowFullScreenState } from "./window-fullscreen.mjs";
import { createWindowNudger } from "./window-nudge.mjs";
import { createDesktopAttention } from "./desktop-attention.mjs";
import { unreadBadgeIcon } from "./color-dot.mjs";
import { createAllWindowsClosedQuit } from "./window-all-closed.mjs";
import { createPageContexts, isAccountHome } from "./page-contexts.mjs";
import { APP_ICON, createLoadRecovery, isAppPage, loadErrorPage, loadingPage, loadOutcome, recoveryIconDataUrl, uiBundleState, waitForUiBundle } from "./load-recovery.mjs";
import { confirmLanguage } from "./update-confirm.mjs";
import { normalizeBotHotkeyConfig, normalizeRoster, slotAccelerator } from "./bot-roster.mjs";
import { citedFileCopy, collisionFreeDownloadPath, defaultSaveName, localFilesExist, openLocalFile, revealDownloadWhenDone, revealInFolder, withSavableFile, writePrivateFile } from "./save-file.mjs";
import { openPdfInDefaultApp } from "./open-pdf.mjs";
import { desktopViewerPermissionAllowed } from "./desktop-viewer-permissions.mjs";
import { appPermissionHandlers, connectorSetupUrl, externalOpenUrl, externalWebUrl } from "./app-permissions.mjs";
import { writeClipboardText } from "./clipboard-write.mjs";
import {
  createManagedCompanionTunnel,
  managedCompanionTunnelAccess,
  resolveCloudflaredBinary,
  resolveManagedCompanionGuardian,
} from "./managed-companion-tunnel.mjs";
import { createSecureCredentialState } from "./secure-credential-state.mjs";
import {
  createPhoneSecretSaveCoordinator,
  createPhoneSecretIdentity,
  decodePhoneSecretSaveRequest,
  phoneSecretPrivateKeyMessage,
  readPhoneSecretIdentity,
  withPhoneSecretIdentity,
} from "./phone-secret-identity.mjs";
import {
  desktopCompanionAccess,
  pairDesktopCompanion,
  startDesktopCompanionRelay,
  withDesktopCompanionAccess,
  withoutDesktopCompanionAccess,
} from "./desktop-companion-client.mjs";
import { mainPageRendererArguments } from "./main-page-renderer-arguments.mjs";
import { rendersWithoutGpu } from "./software-rendering.mjs";
import { unreachableServerDetail } from "./unreachable-server.mjs";
import { isKnownSkin, skinChrome } from "./skin-overlay.cjs";
import { createRetroAssistantWindow, DETACHED_QUERY } from "./retro-assistant-window.mjs";
import { createFloatingBotWindows, FLOATING_QUERY, waitForPage as waitForFloatingPage } from "./floating-bot-window.mjs";
import { createDataWindows } from "./data-window.mjs";
import { createArtifactWindows } from "./artifact-window.mjs";
import { createBotHotkeys, createMascotHotkey, createModifierProbe } from "./mascot-hotkey.mjs";
import { captureAccelerator, createCaptureHotkey } from "./screen-capture-hotkey.mjs";
import { installCredentialStoreIpc, lastCredentialReset, readSecureCredentials } from "./secure-credentials.mjs";
import { createControlPlaneClient } from "./control-plane-client.mjs";
import {
  companionAccountCleanupPending,
  createCompanionAccountService,
  resolveCompanionControlPlaneURL,
} from "./companion-account-service.mjs";
import capabilitiesModule from "./capabilities.cjs";
import environmentsModule from "./environments.cjs";
import { vouchForPlainHttpServers } from "./plain-http-servers.mjs";
import bundledUiModule from "./bundled-ui.cjs";
import oidcSignInModule from "./oidc-system-sign-in.cjs";
import localOriginModule from "./local-origin.cjs";
import { buildApplicationMenu } from "./menu.mjs";
import { createComputerSharing, validateSharedFolders } from "./computer-sharing.mjs";
import { createDesktopBridge, sweepBotTmpRoot } from "./desktop-bridge.mjs";
import { MAC_APP_IDS, macAppEnabled, macAppOfTool, macAppsStatus, macAppsStatusLive, requestMacAppAutomation, runMacAppCall, testMacApp, writeMacAppSettings } from "./mac-apps.mjs";
import { applyAppIcon, createAppIconStore, devBundleHasSystemIcon, parseAppIconRequest, windowIconImage } from "./app-icon.mjs";
import { WINDOWS_APP_USER_MODEL_ID, createWindowsAppLaunchers, shortcutFolders, updateShortcutIcons } from "./windows-shortcuts.mjs";
import { applicationsDirectory as linuxApplicationsDirectory, createLinuxAppLaunchers } from "./linux-app-launchers.mjs";
import { createProxyCredentialStore, createProxyCredentials, proxyPasswordAnswerScript, proxyPasswordPage } from "./proxy-credentials.mjs";
import { createLocalModelKeyStore } from "./local-model-keys.mjs";
import { createLocalVm } from "./local-vm.mjs";
import { acquireDataDirLease } from "./data-dir-lease.mjs";
import { setWindowsLeaseLanguageProvider } from "./windows-lease-permissions.mjs";
import { defaultDataDir, fetchEnvironmentDescriptor, isAppLink, URL_SCHEME } from "./legacy-names.mjs";
import { reviveAfterFailedSwitch, switchLocalEnvironment, waitForLease } from "./environment-switch.mjs";
import { createManagedDesktopClient, createManagedDesktopRelay, createManagedDesktopStore } from "./managed-desktop.mjs";
import { createOrgLibrary } from "./org-library.mjs";
import { createCompanyBackups } from "./company-backups.mjs";
import { createOrgMemoryCache } from "./org-memory-cache.mjs";
import { createSecurityKeyBrowser } from "./security-key-browser.mjs";
import { openFolderInObsidian } from "./obsidian-vault.mjs";
import { createCompanyBackupSchedule } from "./company-backup-schedule.mjs";
import { keepUserDataInPlace, RUNTIME_NAME } from "./user-data-location.mjs";
import { migrateSafeStorageKeychain } from "./keychain-migration.mjs";
import { DISPLAY_NAME, FULL_NAME } from "./app-name.mjs";

// Before anything reads userData: the folder is pinned (moved once from
// "openmausbot" to "sagax"), never derived from the on-screen name, and the
// keychain secret keeps its name (see user-data-location.mjs).
keepUserDataInPlace(app);
// Inert while the runtime name is still RUNTIME_NAME. Once it changes, the
// new "<name> Safe Storage" keychain entry is copied from the old one before
// safeStorage is first used (keychain-migration.mjs).
const keychainReady = app.getName() !== RUNTIME_NAME
  ? migrateSafeStorageKeychain({ to: app.getName(), log: (line) => console.warn(line) }).catch(() => "failed")
  : Promise.resolve("same");
// The native About panel (macOS app menu, Linux) would say "openmausbot".
app.setAboutPanelOptions({ applicationName: FULL_NAME });

const { desktopCapabilities, nativeDesktopActions } = capabilitiesModule;
const nativeActions = nativeDesktopActions(process.platform);
const require = createRequire(import.meta.url);
const { createDisplayMediaGuard, invokeDisplayMediaCallback, listenResponse, listensToComputer, selectCaptureSource } = require(
  "./screen-preview.cjs",
);
const { STAGE_PREFIX: APPIMAGE_CUA_STAGE_PREFIX } = require("./cua-linux-bundle.cjs");
const { desktopViewerUrl, sameDesktopViewerOrigin } = require("./desktop-viewer.cjs");
const { createDesktopWorkspaceManager } = require("./desktop-workspace.cjs");
const { createTrustedApprovalModeCoordinator } = require("./approval-trusted-mode.cjs");
const { DESKTOP_MUTATION_HEADER, desktopServerHeaders } = require("./desktop-server-auth.cjs");
const { MIN_BOUNDS, normalizeUnreadCount, parseWindowState, resolveWindowState } = require("./window-state.cjs");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 127.0.0.1 explicitly — vite binds IPv4; a bare "localhost" here can
// resolve to ::1 and paint a black window
const DEV_URL = process.env.ELECTRON_START_URL ?? "http://127.0.0.1:5199";
let SERVER_PORT = 8799;
// Settings > Appearance > App icon (electron/app-icon.mjs). Read lazily:
// userData is pinned before anything reads it.
let appIconStoreInstance = null;
const appIconStore = () => (appIconStoreInstance ??= createAppIconStore(app.getPath("userData")));
function savedAppIcon() {
  try { return appIconStore().load(); } catch { return null; }
}
/** The icon a new window opens with: the person's custom one on Windows
 * and Linux (the taskbar shows the window's icon), else the app's. */
function currentWindowIcon() {
  return process.platform === "darwin" ? APP_ICON : windowIconImage(savedAppIcon(), process.platform, nativeImage, APP_ICON);
}
// Windows: the taskbar draws the icon stored in the shortcut that owns the
// window's AppUserModelId, which a runtime setIcon cannot change (#1004).
function updateWindowsShortcutIcons(saved) {
  if (process.platform !== "win32" || !app.isPackaged) return;
  try {
    updateShortcutIcons({
      shell,
      folders: shortcutFolders({ appData: app.getPath("appData"), desktop: app.getPath("desktop") }),
      exePath: process.execPath,
      iconPath: saved?.ico ?? null,
    });
  } catch (error) { console.warn("[app-icon] shortcut update failed", error); }
}
function showAppIcon(saved) {
  updateWindowsShortcutIcons(saved);
  return applyAppIcon(saved, {
    platform: process.platform,
    app,
    windows: BrowserWindow.getAllWindows(),
    nativeImage,
    defaultIconPath: APP_ICON,
    // A runtime Dock image drops the Liquid Glass rendering of the bundle
    // icon, so the default is the bundle's own (null), except in an
    // unpackaged run without a compiled icon, which shows the flat PNG.
    defaultDockIcon: !app.isPackaged && !devBundleHasSystemIcon() ? APP_ICON : null,
  });
}
let desktopViewerWindow = null;
let desktopViewerOwner = null;
let desktopViewerContext = { contextId: null };
let desktopWorkspaceManager = null;
let desktopWorkspaceOwner = null;
let pendingOrganizationEntry = takeOrganizationDeepLink(process.argv);
let pendingPackageInstallUrl = pendingOrganizationEntry ? null : packageUrlFromCommandLine(process.argv);
let pendingChatLink = pendingOrganizationEntry ? null : chatLinkInArgv(process.argv);
// An installed app's link (#6601), and whether the main window it starts stays hidden (macOS).
let pendingPageLink = pendingOrganizationEntry ? null : pageLinkFromCommandLine(process.argv);
let mainHiddenForPageLink = false;
let organizationEntryReady = false;
let mainWindow = null;
// The main window's pages, one per account (electron/page-contexts.mjs):
// switching accounts shows the page already open for that account.
let pageContexts = null;
const serverUnavailableWindows = new WeakSet();

/** The page the person sees in the main window: the active account's. */
function mainPage() {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  const page = pageContexts?.activeContents() ?? mainWindow.webContents;
  return page && !page.isDestroyed() ? page : null;
}

/** Personal's address: this computer's server, also under a port it no
 * longer answers on (a window opened while it was down), never a saved
 * server's. */
function isPersonalOrigin(origin) {
  if (origin === rendererOrigin()) return true;
  try {
    const url = new URL(origin);
    return url.protocol === "http:" && url.hostname === "127.0.0.1" && !environmentsState.environments.some((entry) => entry.origin === origin);
  } catch {
    return false;
  }
}

/** This computer's own page (Personal), open or hidden, or null. */
function localPage() {
  const page = pageContexts?.contentsFor(rendererOrigin()) ?? null;
  return page && !page.isDestroyed() ? page : null;
}

/** Any page of the main window, the hidden accounts' included. */
function isMainWindowPage(contents) {
  if (!contents || !mainWindow || mainWindow.isDestroyed()) return false;
  return contents === mainWindow.webContents || pageContexts?.isPage(contents) === true;
}

/** What the modules that drive a page (floating bots, Hibou 98, Data and
 * artifact windows, dictation) are handed: the page, as a window would be. */
function pageHandle(contents) {
  if (!contents) return null;
  return { webContents: contents, isDestroyed: () => contents.isDestroyed() || !mainWindow || mainWindow.isDestroyed() };
}
let unreadCount = 0;
let unreadOverlayIcon;

function windowStateFile() {
  return path.join(app.getPath("userData"), "window-state.json");
}

function readWindowState() {
  try {
    return parseWindowState(fs.readFileSync(windowStateFile(), "utf8"));
  } catch {
    return null;
  }
}

function writeWindowState(win) {
  if (!win || win.isDestroyed()) return;
  const file = windowStateFile();
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      temporary,
      JSON.stringify({ bounds: win.getNormalBounds(), maximized: win.isMaximized() }),
      { mode: 0o600 },
    );
    fs.renameSync(temporary, file);
  } catch (error) {
    try {
      fs.rmSync(temporary, { force: true });
    } catch {}
    slog(`window state save failed: ${error?.message ?? error}`);
  }
}

function installWindowStatePersistence(win) {
  let timer = null;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    writeWindowState(win);
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, 250);
    timer.unref?.();
  };
  win.on("resize", schedule);
  win.on("move", schedule);
  // The renderer's caption buttons track the native maximize state (the
  // restore/maximize glyph flips); a lost push just leaves a stale glyph
  // until the next toggle, so a send failure is not fatal.
  const pushMaximized = () => {
    try {
      if (win.isDestroyed()) return;
      // every account's page draws the caption buttons, the hidden ones too
      const pages = win === mainWindow && pageContexts ? pageContexts.openOrigins().map((origin) => pageContexts.contentsFor(origin)) : [];
      for (const page of new Set([win.webContents, ...pages])) {
        if (page && !page.isDestroyed()) page.send("window:maximized-changed", win.isMaximized());
      }
    } catch {}
  };
  win.on("maximize", pushMaximized);
  win.on("unmaximize", pushMaximized);
  win.on("maximize", schedule);
  win.on("unmaximize", schedule);
  // OS fullscreen label (#2043): every account page of this window hears it.
  attachFullscreenPush(win, () => {
    const pages = win === mainWindow && pageContexts ? pageContexts.openOrigins().map((origin) => pageContexts.contentsFor(origin)) : [];
    return [...new Set([win.webContents, ...pages])];
  });
  win.on("close", flush);
}

function applyUnreadBadge(win = mainWindow) {
  const count = normalizeUnreadCount(unreadCount);
  if (process.platform === "win32") {
    if (!win || win.isDestroyed()) return;
    if (unreadOverlayIcon === undefined) unreadOverlayIcon = unreadBadgeIcon(nativeImage); // a dot: the overlay sits on the app's own icon
    win.setOverlayIcon(
      count > 0 ? unreadOverlayIcon : null,
      count > 0 ? `${count} unread conversation${count === 1 ? "" : "s"}` : "No unread conversations",
    );
    return;
  }
  if (process.platform === "darwin" || process.platform === "linux") desktopAttention.setBadge(count);
}

// GNOME groups the window with its installed desktop entry only when both
// identities match. This must run before Electron becomes ready. Ubuntu also
// uses Chromium's software renderer: the supported machine reproduced two
// NVIDIA/libGLES GPU-process crashes that left an invisible focused window
// intercepting input. This app is not graphics-heavy, so reliability wins.
// Settings > Appearance > Desktop: "Use hardware acceleration" (on by
// default). It can only be decided before ready, so a change made in the app
// is kept in userData (desktop-shell-preferences.mjs) and applies at the
// next launch. A missing key keeps the default.
let shellHardwareAcceleration = true;
try {
  shellHardwareAcceleration = readShellPreferences(app.getPath("userData")).hardwareAcceleration;
} catch { /* the default stays */ }
// Both ways in are one decision (electron/software-rendering.mjs): turning the
// GPU off here, and telling the page about it so its glass pop-ups go solid
// instead of having their blur redrawn on the CPU.
const softwareRendering = rendersWithoutGpu({ platform: process.platform, hardwareAcceleration: shellHardwareAcceleration });
if (softwareRendering) app.disableHardwareAcceleration();
if (process.platform === "linux") app.setDesktopName("com.openmausbot.app.desktop");

// One instance per user: without this lock a second launch forks a second
// harness server on a fallback port and splits data dirs in two. The loser
// exits before any child or window exists; the winner surfaces itself.
// Windows: the install's AppUserModelId, so the shortcuts and taskbar pins
// the installer made are the same app as the running window (#1004).
if (process.platform === "win32") app.setAppUserModelId(WINDOWS_APP_USER_MODEL_ID);
if (!app.requestSingleInstanceLock()) {
  console.log("[desktop] Sagax is already running — focusing that window");
  process.exit(0);
}

// An update install can start the new build while this process is still
// inside the deferred before-quit cleanup further down, still holding the
// lock; the relaunched copy then loses the check above and exits, leaving a
// dead Starting window with no server. Electron's native autoUpdater emits
// before-quit-for-update only when an update drives the quit (the vendored
// electron-updater re-emits it on the same object before app.quit()), so the
// lock is released on that event — never in before-quit, where a normal quit
// would allow a concurrent second instance.
// An update closes every window before app.quit() runs (so before
// before-quit): the macOS close-to-hide below must let those closes through.
let quittingForUpdate = false;
nativeAutoUpdater.on("before-quit-for-update", () => {
  quittingForUpdate = true;
  releaseSingleInstanceLock(app);
  // The organization sign-in cookie survives the update (2026-10-20).
  if (app.isReady()) void flushSessionCookies(session.defaultSession, { log: slog });
});

/** Hand a pending link to THIS computer's UI. False while it has to wait:
 * the page is loading or not open yet. Another account on screen switches
 * to Personal (at once when its page is open) and the link follows. */
function sendToLocalPage(_win, channel, value) {
  const page = localPage();
  if (activeRemote(environmentsState)) void workspaceMenuAction(() => switchEnvironment(LOCAL_ID));
  if (!page || page.isLoadingMainFrame()) return false;
  let showingLocal = false;
  try {
    showingLocal = new URL(page.getURL()).origin === rendererOrigin();
  } catch {}
  if (!showingLocal) return false;
  page.send(channel, value);
  return true;
}

// A package installs into this computer's workspace.
function deliverPackageInstall(win = mainWindow) {
  if (pendingPackageInstallUrl && sendToLocalPage(win, "package:install", pendingPackageInstallUrl)) pendingPackageInstallUrl = null;
}

/** Server mode's own page: the organization server drawn with this app's
 * bundle (bundled-ui.cjs). Its chats are that server's, so a chat link goes
 * there, and the window shows that server when Personal was on screen. */
function sendToServerModePage(_win, channel, value) {
  const locked = serverModeEnvironment(environmentsState);
  if (!locked) return false;
  if (environmentsState.activeId !== locked.id) void workspaceMenuAction(() => switchEnvironment(locked.id));
  const page = pageContexts?.contentsFor(locked.origin) ?? null;
  if (!page || page.isDestroyed() || page.isLoadingMainFrame()) return false;
  let showingServer = false;
  try {
    showingServer = new URL(page.getURL()).origin === new URL(locked.origin).origin;
  } catch {}
  if (!showingServer) return false;
  page.send(channel, value);
  return true;
}

// A chat link names a chat on this computer, or in server mode on the
// organization server.
function deliverChatLink(win = mainWindow) {
  // An installed app's link goes to this computer's page, which opens the app in its own window.
  if (pendingPageLink && sendToLocalPage(win, "chat:open", pendingPageLink)) {
    watchPageLinkOpened({ link: pendingPageLink, isOpen: (id) => artifactWindows.list().includes(`page:${id}`), reveal: revealForLink });
    pendingPageLink = null;
  }
  if (!pendingChatLink) return;
  const sent = serverModeEnvironment(environmentsState)
    ? sendToServerModePage(win, "chat:open", pendingChatLink)
    : sendToLocalPage(win, "chat:open", pendingChatLink);
  if (sent) pendingChatLink = null;
}

// Set once boot has made its first window; until then boot owns window creation.
let openWindowForLink = null;

/** Bring the app forward for a link. macOS keeps running with every window
 * closed, and open-url does not fire activate there, so a link that finds no
 * window opens one; its pending link is delivered when that page loads. */
function revealForLink() {
  // The app window, where the link opens, even when another window (a
  // desktop viewer) had focus.
  const appWindow = mainWindow && !mainWindow.isDestroyed() ? [mainWindow] : BrowserWindow.getAllWindows();
  if (activateExistingWindow(appWindow)) return;
  openWindowForLink?.();
}

function queuePackageInstall(rawLink) {
  const packageUrl = packageUrlFromDeepLink(rawLink);
  if (!packageUrl) return false;
  pendingPackageInstallUrl = packageUrl;
  revealForLink();
  deliverPackageInstall();
  return true;
}

// An installed app's launcher (#6601): only the app's window comes forward.
// macOS keeps the main window as it is; with none yet, it is made hidden.
function queuePageLink(rawLink) {
  const link = pageLinkFrom(rawLink);
  if (!link) return false;
  pendingPageLink = link;
  const way = mainWindowForPageLink({ platform: process.platform, hasMainWindow: Boolean(mainWindow && !mainWindow.isDestroyed()) });
  if (way === "reveal") revealForLink();
  else if (way === "open-hidden") { mainHiddenForPageLink = true; openWindowForLink?.(); }
  deliverChatLink();
  return true;
}

function queueChatLink(rawLink) {
  const link = chatLinkFrom(rawLink);
  if (!link) return false;
  pendingChatLink = link;
  revealForLink();
  deliverChatLink();
  return true;
}

// "Sign in with Pulsatrix" always runs in the system browser, never in a
// window of this app: passkeys and password managers live there
// (electron/oidc-system-sign-in.cjs). The browser comes back on a one-shot
// 127.0.0.1 listener, or on sagax://auth when only that is possible.
// The sagax:// sign-in this app is waiting for, if any:
const pendingSystemSignIn = oidcSignInModule.createPendingSystemSignIn();
// The credential just loaded into the main window's /pair from that return:
// /pair redeems it without asking only when this confirms it.
const signInHandoff = oidcSignInModule.createSignInHandoff();
/** The sign-in in progress: { origin, url, loopback } or null. */
let currentSignIn = null;
/** What the main window's /pair shows: idle, waiting (Cancel, Reopen the
 * browser) or an error code (timeout, unsupported, browser, unreachable). */
let signInState = { status: "idle" };
/** Bumped by every start and cancel, so a slower earlier start gives up. */
let signInAttempt = 0;

/** Every step of "Sign in with Pulsatrix", never the credential: the app
 * log (server.log), and stdout in a dev run. */
function signInLog(line) {
  slog(`sign-in: ${line}`);
  if (!app.isPackaged) console.log(`[sign-in] ${line}`);
}

/** Log how the main window's redeem of a handed-over credential answers
 * (POST <origin>/api/auth/pair), once, for two minutes. Status only. */
let redeemWatchTimer = null;
let stopRedeemWatch = () => {};
function watchSignInRedeem(win, origin) {
  // the default session's end-of-request listener is shared
  // (requestEndHub): this watch subscribes to it, never replaces it
  const shared = win.webContents.session === session.defaultSession;
  const requests = win.webContents.session.webRequest;
  stopRedeemWatch();
  let unsubscribe = () => {};
  const stop = () => {
    if (redeemWatchTimer) clearTimeout(redeemWatchTimer);
    redeemWatchTimer = null;
    unsubscribe();
    if (!shared) {
      try { requests.onCompleted(null); requests.onErrorOccurred(null); } catch { /* window gone */ }
    }
  };
  stopRedeemWatch = stop;
  const filter = { urls: [`${origin}/api/auth/pair`, `${origin}/api/auth/pair?*`] };
  const matches = (url) => url === `${origin}/api/auth/pair` || (url ?? "").startsWith(`${origin}/api/auth/pair?`);
  const onCompleted = (details) => {
    if (details.method !== "POST") return;
    // The /pair page's look-up of whose credential it is (?preview=1) redeems
    // nothing: keep waiting for the redeem itself.
    if (/[?&]preview=1(?:&|$)/.test(details.url ?? "")) {
      signInLog(`preview POST ${origin}/api/auth/pair answered ${details.statusCode}`);
      return;
    }
    signInLog(`redeem POST ${origin}/api/auth/pair answered ${details.statusCode}${details.responseHeaders && Object.keys(details.responseHeaders).some((h) => h.toLowerCase() === "set-cookie") ? " with a session cookie" : ""}`);
    stop();
    // Signed in: the local server learns who its owner is there.
    if (details.statusCode >= 200 && details.statusCode < 300) void ownerIdentitySync.refresh("sign-in");
  };
  const onErrorOccurred = (details) => {
    signInLog(`redeem POST ${origin}/api/auth/pair failed (${details.error})`);
    stop();
  };
  if (shared) {
    unsubscribe = requestEndHub.subscribe((kind, details) => {
      if (!matches(details?.url)) return;
      if (kind === "completed") onCompleted(details);
      else onErrorOccurred(details);
    });
  } else {
    requests.onCompleted(filter, onCompleted);
    requests.onErrorOccurred(filter, onErrorOccurred);
  }
  redeemWatchTimer = setTimeout(() => {
    signInLog("no redeem request from /pair within two minutes");
    stop();
  }, 120_000);
  redeemWatchTimer.unref?.();
}

function setSignInState(next) {
  signInState = next;
  mainPage()?.send("pulsatrix-sign-in:changed", signInState);
}

/** What the saved server says about desktop returns, or null when it cannot be read. */
async function serverSignInSupport(origin) {
  try {
    const res = await fetchEnvironmentDescriptor(origin, { signal: AbortSignal.timeout(3_000), redirect: "error" });
    if (!res.ok) return null;
    return oidcSignInModule.signInSupport(await res.json());
  } catch {
    return null;
  }
}

/** Whether `scheme`:// links reach this exact running copy of the app. */
async function thisAppOwnsAuthScheme(scheme) {
  const isDefault = app.isDefaultProtocolClient(scheme);
  let handlerPath = null;
  if (isDefault && (process.platform === "darwin" || process.platform === "win32")) {
    try {
      handlerPath = (await app.getApplicationInfoForProtocol(`${scheme}://auth`))?.path ?? null;
    } catch {
      handlerPath = null;
    }
  }
  return oidcSignInModule.ownsScheme({
    isDefault,
    handlerPath,
    appPath: oidcSignInModule.appHandlerPath(process.execPath, process.platform),
    platform: process.platform,
  });
}

function bringMainWindowForward(win) {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (process.platform === "darwin") app.focus({ steal: true });
}

/** A credential or an error came back for `origin`: open /pair on it. */
function deliverSignInReturn(parsed) {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  if (!win || activeEnvironment(environmentsState)?.origin !== parsed.origin) {
    signInLog(`ignored a return from ${parsed.origin}: ${win ? "that server is no longer the selected one" : "no main window"}`);
    return;
  }
  signInHandoff.accept(parsed);
  const target = oidcSignInModule.authReturnTarget(parsed);
  // That server's own page: the account on screen.
  const page = mainPage() ?? win.webContents;
  let showing = "nothing";
  try { showing = new URL(page.getURL()).origin + new URL(page.getURL()).pathname; } catch { /* blank */ }
  signInLog(`${"code" in parsed ? "credential" : `error (${parsed.error})`} handed to the main window (was on ${showing}), loading ${oidcSignInModule.redactedTarget(target)}`);
  if ("code" in parsed) watchSignInRedeem(win, parsed.origin);
  page.loadURL(target).catch((error) => signInLog(`the main window could not load /pair (${error?.code ?? error?.message ?? "error"})`));
  bringMainWindowForward(win);
}

/** Stop waiting: close the loopback listener and forget the scheme return. */
function cancelPulsatrixSignIn() {
  const current = currentSignIn;
  if (current) signInLog(`cancelled the waiting sign-in on ${current.origin}`);
  currentSignIn = null;
  signInAttempt += 1;
  pendingSystemSignIn.clear();
  current?.loopback?.cancel();
  setSignInState({ status: "idle" });
}

/** Start "Sign in with Pulsatrix" for the selected saved server, in the
 * system browser. `loginStart` is that server's /auth/oidc/start. */
async function startPulsatrixSignIn(_win, loginStart) {
  const start = oidcSignInModule.oidcLoginStartUrl(loginStart, environmentsState);
  if (!start) return;
  const origin = new URL(start).origin;
  cancelPulsatrixSignIn();
  const attempt = signInAttempt;
  signInLog(`starting on ${origin}`);
  const support = await serverSignInSupport(origin);
  if (attempt !== signInAttempt) return;
  signInLog(support ? `${origin} supports loopback return: ${support.loopbackReturn}, sagax return: ${support.nativeReturn}` : `${origin} environment unreachable`);
  if (!support) {
    setSignInState({ status: "error", origin, error: "unreachable" });
    return;
  }
  let loopback = null;
  if (support.loopbackReturn) {
    try {
      loopback = await oidcSignInModule.startLoopbackReturn({ log: signInLog });
    } catch (error) {
      signInLog(`could not listen on 127.0.0.1 (${error?.code ?? "error"})`);
    }
  }
  // sagax://auth, when this copy of the app owns the scheme; the start names
  // it as its return when the server takes one.
  const owns = support.nativeReturn && !loopback ? await thisAppOwnsAuthScheme(URL_SCHEME) : false;
  const ownsSagax = owns && support.sagaxReturn;
  if (attempt !== signInAttempt) {
    loopback?.cancel();
    return;
  }
  const path = oidcSignInModule.chooseReturnPath({
    loopbackReturn: support.loopbackReturn,
    loopbackReady: Boolean(loopback),
    nativeReturn: support.nativeReturn,
    ownsScheme: owns,
  });
  if (path === "unsupported") {
    loopback?.cancel();
    signInLog(`${origin} cannot come back to this app (server loopback return: ${support.loopbackReturn}, this app owns sagax: ${owns})`);
    setSignInState({ status: "error", origin, error: "unsupported" });
    return;
  }
  if (path !== "loopback") {
    loopback?.cancel();
    loopback = null;
    pendingSystemSignIn.begin(origin);
  }
  const fresh = new URL(start).searchParams.get("fresh") === "1";
  const url = oidcSignInModule.desktopStartUrl(origin, loopback?.returnTo ?? (ownsSagax ? oidcSignInModule.sagaxReturnLink(origin) : undefined), fresh);
  const current = { origin, url, loopback };
  currentSignIn = current;
  setSignInState({ status: "waiting", origin });
  signInLog(`return path ${path}; opening the system browser`);
  loopback?.result.then((outcome) => {
    signInLog(`listener settled: ${"code" in outcome ? "credential" : Object.keys(outcome)[0]}${currentSignIn !== current ? " (no longer the current sign-in, dropped)" : ""}`);
    if (currentSignIn !== current) return;
    currentSignIn = null;
    if ("code" in outcome || "error" in outcome) {
      setSignInState({ status: "idle" });
      deliverSignInReturn({ origin, ...outcome });
    } else if ("timeout" in outcome) {
      setSignInState({ status: "error", origin, error: "timeout" });
    }
  });
  try {
    await shell.openExternal(url);
    signInLog("system browser opened");
  } catch {
    signInLog("the system browser could not open the sign-in");
    if (currentSignIn === current) {
      cancelPulsatrixSignIn();
      setSignInState({ status: "error", origin, error: "browser" });
    }
  }
}

/** Handle a sagax://auth link. Returns whether it was one. The
 * credential is never logged. */
function takeAuthReturnLink(rawUrl) {
  if (typeof rawUrl !== "string" || !isAppLink(rawUrl, "auth")) return false;
  const parsed = environmentsModule.parseAuthReturnLink(rawUrl, environmentsState);
  if (!parsed) {
    signInLog("ignored a sagax://auth link that does not name a saved server");
    return true;
  }
  if (!pendingSystemSignIn.take(parsed.origin)) {
    signInLog(`ignored a sagax://auth return from ${parsed.origin} that this app did not start or that expired`);
    return true;
  }
  if (currentSignIn?.origin === parsed.origin) currentSignIn = null;
  setSignInState({ status: "idle" });
  deliverSignInReturn(parsed);
  return true;
}

app.on("open-url", (event, url) => {
  if (takeAuthReturnLink(url)) {
    event.preventDefault();
    return;
  }
  if (!queueOrganizationEntry(url) && !queuePackageInstall(url) && !queueChatLink(url) && !queuePageLink(url)) return;
  event.preventDefault();
});

app.on("second-instance", (_event, commandLine) => {
  const authReturn = Array.isArray(commandLine) ? commandLine.find((arg) => isAppLink(arg, "auth")) : undefined;
  if (authReturn && takeAuthReturnLink(authReturn)) return;
  if (takeOrganizationDeepLink(commandLine)) {
    queueOrganizationEntry(ORGANIZATION_DEEP_LINK);
    return;
  }
  const packageUrl = packageUrlFromCommandLine(commandLine);
  if (packageUrl) pendingPackageInstallUrl = packageUrl;
  const chatLink = chatLinkInArgv(commandLine);
  if (chatLink) pendingChatLink = chatLink;
  if (queuePageLink(pageLinkFromCommandLine(commandLine))) return;
  revealForLink();
  // The app window, not whichever window is listed first: the loading
  // screen or a desktop viewer can be, and neither is the chat page.
  deliverPackageInstall();
  deliverChatLink();
});

// Packaged: the harness server ships in Resources (compiled JS, zero deps)
// and runs on Electron's own Node via utilityProcess. It serves the built
// UI too, so the window talks to one origin and there is no dev proxy.
// A stray server on the default port must not brick the app — fall back to
// alternate ports until one binds AND identifies as ours (the probe checks
// our API shape, not just a 200).
let serverProc = null;
// This computer's driver connection goes only to the server this app
// launched, over its private parent port (electron/local-computer-grant.mjs).
const localComputerGrant = createLocalComputerGrant({
  current: () => currentCuaConnection(),
  isCurrent: (proc) => serverSupervisor.isCurrent(proc),
  log: (line) => slog(line),
});
const agentSessions = desktopAgentSessions(app, () => serverProc);

/** Settles once the local server answers /api/health (startServerOn). */
let localServerAnswering = Promise.resolve();
// The first page load comes from this app's bundle while the server loads
// (electron/boot-ui.mjs), once per launch.
let bootUiUsed = false;
function installBootUi(port) {
  if (!app.isPackaged || bootUiUsed) return;
  bootUiUsed = true;
  const { protocol } = session.defaultSession;
  if (protocol.isProtocolHandled("http")) return;
  const boot = createBootUiHandler({
    origin: () => `http://127.0.0.1:${port}`,
    staticDir: path.join(process.resourcesPath, "ui"),
    readFile: (file) => fs.promises.readFile(file),
    // protocol.handle skips session.webRequest: re-apply the owner capability
    // on the forward path so the first renderer mutations are not refused (#5320).
    fetch: (request, init) => forwardBootUiRequest(request, init, {
      fetch: (input, forwardInit) => net.fetch(input, forwardInit),
      token: desktopMutationToken,
    }),
    release: () => {
      try { protocol.unhandle("http"); } catch {}
      slog("boot UI: http handed back to the network");
    },
  });
  try {
    protocol.handle("http", boot.handler);
  } catch (error) {
    slog(`boot UI: could not take over http (${error?.message ?? error})`);
    return;
  }
  // Never longer than the start itself.
  const fallback = setTimeout(boot.release, 15_000);
  fallback.unref?.();
}
let serverReady = !app.isPackaged;
let secureCredentials = {};
let secureCredentialState = null;
let desktopDataDirLease = null;
// The data folder this process actually leases and runs its server child on.
// It follows the lease — set at boot, on every switch acquire, and on
// rollback — not environmentsState.activeId, which also points at a remote
// server or a fallback and so can drift from the folder the child owns.
let runningDataDir = null;
// One local-environment switch at a time: it stops the child and hands the
// data-dir lease, and its probe can run a full boot timeout.
let localSwitchInFlight = false;
let managedDesktop = null;
// The organization library channel: catalog and release bytes for the local runtime only.
let orgLibrary = null;
let companyBackupController = null;
let companyBackupState = { busy: false };
let preparedCompanyRestore = null;
let companyBackupSchedule = null;
let companyBackupClientStateRequest = null;
let companyRestoreCommitting = false;
let companyBackupConfigurationRevision = 0;
const managedDesktopRelay = createManagedDesktopRelay();
const utilityServerExits = new WeakMap();
const trustedApprovalMode = createTrustedApprovalModeCoordinator({ randomId: randomUUID });
const desktopMutationToken = randomBytes(32).toString("base64url");
// One id for this launch of the app, given to every server child it starts:
// routines marked to run when the app starts run once per launch, not again
// when the app restarts a crashed server or switches back to a workspace.
const desktopLaunchId = randomUUID();
const companionMutationToken = randomBytes(32).toString("base64url");
// Owner identity and offline returns use the private parent port.
const ownerIdentitySync = createOwnerIdentitySync({
  returnOffline: true,
  environments: () => environmentsState,
  fetch: (url, init) => session.defaultSession.fetch(url, { ...init, bypassCustomProtocolHandlers: true }),
  post: (message) => {
    if (!serverProc) return false;
    try {
      serverProc.postMessage(message);
      return true;
    } catch (error) {
      slog(`owner identity sync failed: ${error?.message ?? error}`);
      return false;
    }
  },
  log: slog,
});
const machineWorker = createMachineWorker({
  origins: () => organizationOrigins(environmentsState),
  localOrigin: () => `http://127.0.0.1:${SERVER_PORT}`,
  identity: () => readMachineIdentity(path.join(app.getPath("userData"), "machine-worker.json")),
  fetchOrg: (url, init) => session.defaultSession.fetch(url, { ...init, bypassCustomProtocolHandlers: true }),
  fetchLocal: (url, init) => fetch(url, init),
  log: (line) => slog(line),
});
const serverSupervisor = createServerSupervisor({
  restart: () => startServerOn(SERVER_PORT),
  stop: stopUtilityServer,
  onPort(port) {
    SERVER_PORT = port;
    setLocalOrigin(rendererOrigin());
  },
  onReady(proc) {
    serverProc = proc;
    serverReady = true;
    serverStartConflictOnly = false;
    slog(`server ready pid=${proc.pid} port=${SERVER_PORT}`);
    reportOwnListeners(proc);
    // Who owns this computer in their organization (name, address, avatar).
    void ownerIdentitySync.serverReady();
    ownerIdentitySync.start();
    void machineWorker.start().catch((error) => slog(`machine worker stopped: ${error?.message ?? error}`));
    // A restarted runtime has no library catalog until main sends it again.
    orgLibrary?.runtimeReady();
    if (managedDesktop) void managedDesktop.refresh().catch(() => {});
    routineWake.start();
    // Existing chat windows reconnect in place, preserving unsent drafts.
    // A window opened during the outage is still on our error page instead.
    // Personal's page in its own view (another account opened the window) too.
    const localView = localPage();
    for (const target of [...BrowserWindow.getAllWindows(), ...(localView ? [localView] : [])]) {
      if (!serverUnavailableWindows.has(target)) continue;
      // The window's own page belongs to another account now: nothing to reload there.
      if (target === mainWindow && pageContexts?.homeOrigin() && !isPersonalOrigin(pageContexts.homeOrigin())) continue;
      // Personal's page, under the port the server now answers on.
      if (target === mainWindow && pageContexts && pageContexts.homeOrigin() !== rendererOrigin()) pageContexts.setHome(rendererOrigin());
      void target.loadURL(`http://127.0.0.1:${SERVER_PORT}`).then(() => {
        serverUnavailableWindows.delete(target);
      }).catch((error) => {
        slog(`recovered server window failed to load: ${error?.message ?? error}`);
      });
    }
  },
  onUnavailable() {
    serverReady = false;
    serverProc = null;
    void machineWorker.stop();
    companyBackupSchedule?.reconcile();
    // nothing to hold for while the scheduler is down; polling resumes on ready
    routineWake.stop();
  },
  onExhausted() {
    slog("server recovery paused after repeated failures; quit and reopen to retry");
    dialog.showErrorBox(
      "The bot server stopped",
      "Automatic recovery could not restart the background server. Quit and reopen Sagax to try again. Interrupted chat turns were not resent.\n\n" +
        `Server log: ${path.join(LOG_DIR, "server.log")}`,
    );
  },
  log: slog,
});

let resolvedDesktopDataDir = null;
function desktopDataDir() {
  // Match the historical desktop fallback for an unset or empty override,
  // then pass this exact resolved path to the utility child. server/config.ts
  // intentionally treats an empty SAGAX_DATA_DIR differently, so inheriting it
  // without normalization would lease one directory and write another.
  // Resolved once: the first call moves ~/.openmausbot to ~/.sagax when no
  // running copy holds it (legacy-names.mjs), and the answer must not change
  // under a running app.
  resolvedDesktopDataDir ??= process.env.SAGAX_DATA_DIR || defaultDataDir({ home: app.getPath("home") });
  return resolvedDesktopDataDir;
}

function stopUtilityServer(proc, options = {}) {
  return stopServerChild(proc, utilityServerExits.get(proc), UTILITY_SERVER_STOP_TIMEOUT_MS, options);
}
let phoneSecretIdentity = null;
let desktopRemoteAccess = null;
let desktopCompanionRelay = null;

const CREDENTIALS_FILE = path.join(app.getPath("userData"), "credentials.bin");

/** Set once per launch: true when the store could not be READ, which is not
 * the same as the user having saved nothing. Everything downstream — the
 * server's view of "configured", and whether we may register a fresh
 * installation — keys off this rather than off an empty object. */
let credentialStoreUnavailable = false;

async function loadSecureCredentials() {
  await keychainReady;
  const result = await readSecureCredentials({
    exists: () => fs.existsSync(CREDENTIALS_FILE),
    isAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
    readFile: () => fs.readFileSync(CREDENTIALS_FILE),
    decrypt: (buffer) => safeStorage.decryptStringAsync(buffer),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
  credentialStoreUnavailable = result.status === "unavailable";
  if (credentialStoreUnavailable) {
    // Deliberately loud. A silent {} here is what made a keychain hiccup
    // look like "your connected apps are gone".
    slog(`credential store unreadable after retries (${result.error}); saved keys are not loaded this launch`);
  }
  return result.credentials;
}

async function saveSecureCredentials(credentials) {
  // A failed read means we do not know what the existing encrypted document
  // contains. Never derive a replacement from that incomplete view: boot
  // migrations must leave plaintext in place so a later launch can retry.
  if (credentialStoreUnavailable) {
    throw new Error("The operating-system credential store could not be read this launch");
  }
  await keychainReady;
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    throw new Error("The operating-system credential store is unavailable");
  }
  fs.mkdirSync(path.dirname(CREDENTIALS_FILE), { recursive: true });
  const encrypted = await safeStorage.encryptStringAsync(JSON.stringify(credentials));
  const temporary = `${CREDENTIALS_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, encrypted, { mode: 0o600 });
  fs.renameSync(temporary, CREDENTIALS_FILE);
}

// The workspace credentials (xai/box/voice/OpenCode keys) get an at-rest
// treatment in the OS credential store. New packaged-app saves go straight
// through credential:set below; this boot-time sweep also migrates plaintext
// left by older versions or direct development clients.
// See workspace-credentials.mjs for the exact rules.
async function secureWorkspaceConfig() {
  const dataDir = desktopDataDir();
  const configPath = path.join(dataDir, "config.json");
  try {
    const config = fs.existsSync(configPath) ? JSON.parse(fs.readFileSync(configPath, "utf8")) : {};
    const migrated = migrateWorkspaceCredentials(config, secureCredentials);
    // Grok voice runs on the xAI key (2026-10-14): fold an older Grok voice key into it.
    const folded = foldGrokVoiceCredential(migrated.credentials);
    // credentials.bin first: if the OS store cannot take the secrets, the
    // plaintext stays put and the next boot retries — losing the only copy
    // is the one unacceptable outcome
    if (migrated.credentialsChanged || folded.changed) await saveSecureCredentials(folded.credentials);
    secureCredentials = folded.credentials;
    const foldLine = grokVoiceFoldLog(folded.outcome);
    if (foldLine) slog(foldLine);
    if (!migrated.configChanged) return;
    const temporary = `${configPath}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(migrated.config, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, configPath);
  } catch (error) {
    if (error?.code !== "ENOENT") slog(`credential migration failed: ${error?.message ?? error}`);
  }
}

// The interaction bench (docs/perf/interaction-bench.md) runs a copy of the
// packaged app beside the installed one: its logs stay in its own userData,
// it never takes the sagax:// links and never updates itself.
const PERF_BENCH = process.env.SAGAX_PERF_BENCH === "1";
if (PERF_BENCH) app.setAppLogsPath(path.join(app.getPath("userData"), "logs"));
// The bench copy keeps off the installed app's ports (SAGAX_PERF_PORT).
const PACKAGED_SERVER_PORTS = PERF_BENCH && Number(process.env.SAGAX_PERF_PORT) > 0
  ? [Number(process.env.SAGAX_PERF_PORT)]
  : [8799, 18799, 28799];

// The packaged app has no terminal: everything about the server child's life
// goes to server.log in the OS log dir (~/Library/Logs/openmausbot on macOS,
// Console.app-visible; %APPDATA%\sagax\logs on Windows), which is also
// why stdio is piped, not inherited — under a Finder/Explorer launch the
// parent's stdio leads nowhere and a failed boot is otherwise undiagnosable.
const LOG_DIR = app.getPath("logs");
const DESKTOP_CRASH_LOG = path.join(LOG_DIR, "desktop-crashes.log");
const DESKTOP_CRASH_LOG_MAX_BYTES = 512 * 1024;
let desktopLog = null;
let desktopShutdownStarted = false;
const windowlessLaunch = createWindowlessLaunch(); // #6555
import {
  companionAdvertisedHostedUrl,
  companionEnabledAtRest,
  companionOriginTarget,
  companionPairing,
  companionRefreshTailscale,
  companionCloudDesktopAccess,
  companionBrowserControlAccess,
  companionRevoke,
  companionRunning,
  companionSetRoute,
  companionState,
  rememberCompanionEnabled,
  rememberCompanionKeepAwake,
  setCompanionHostedUrl,
  setCompanionLifecycleListener,
  startCompanion,
  stopCompanion,
} from "./companion.mjs";
import { createRoutineWakeHold, rememberRoutineWake, routineWakeSettings } from "./routine-wake.mjs";
import { readDesktopLanguage, writeDesktopLanguage } from "./desktop-language.mjs";
import { readShellPreferences, writeShellPreferences } from "./desktop-shell-preferences.mjs";
import { createQuickBar, macCardOptions } from "./quick-bar.mjs";
import { createPointing } from "./quick-bar-point.mjs";
import { createUsageTray } from "./usage-tray.mjs";
import { systemIdleSnapshot } from "./system-idle.mjs";
import { installFetchGuard, installSessionBlock } from "./upstream-hosts.mjs";
import { reportOwnListeners, serverRequestRefusal } from "./server-session.mjs";
import { isYoutubeEmbedUrl, withYoutubeEmbedReferer } from "./youtube-referer.mjs";
import { createRedirectLedger, createRequestEndHub, isAppServerRequest } from "./desktop-owner-request.mjs";

const requestEndHub = createRequestEndHub();
requestEndHub.subscribe(ownerIdentitySync.observeRequest);
import { isPermissionSettingsUrl, normalizePermissionStatus, permissionAction, permissionsFor } from "./os-permissions.mjs";
import { execFile } from "node:child_process";

// No request from this app reaches the original upstream services, the
// upstream author's repositories or an analytics host: main's own fetch is
// guarded here, every Electron session (windows, webviews, the updater's net
// session) on creation and once ready (electron/upstream-hosts.mjs).
installFetchGuard(globalThis);
// No session but the app window's reaches the local server (upstream
// port): a desktop viewer, a bridge browser or a Local VM pane is never the
// owner. Set once the default session exists (whenReady), before any window.
let serverSessionGuard = null;
app.on("session-created", (created) => installSessionBlock(created, (line) => slog(`network: ${line}`), serverRequestRefusal(created, () => serverSessionGuard)));

/** IPC that controls this computer, its files, its logins or its updater is
 * answered only for the local server's UI (electron/local-origin.cjs). A
 * remote server's page gets a reduced bridge (preload.cjs) in the first
 * place; this is the second wall, shared with cua.mjs, updater.mjs and
 * android-device.mjs. Declared before any handler registration below: a
 * const declared later would be in its temporal dead zone at module load.
 */
const { desktopUiOnly, isDesktopUiSender, isLocalSender: senderIsLocal, localOnly, localOnlySync, setBundledOrigin, setLocalOrigin } = localOriginModule;
const personalUpdaterPage = event => localOriginModule.isPersonalServerPage(event, pageContexts, environmentsState.environments);
const updaterPageAllowed = (event) => isDesktopUiSender(event) || personalUpdaterPage(event);
const keepAwakeBlocker = createKeepAwakeBlocker({ electronBlocker: powerSaveBlocker });
const syncCompanionKeepAwake = createCompanionKeepAwake(keepAwakeBlocker);

// Keep this computer awake for scheduled routines (electron/routine-wake.mjs):
// the scheduler lives in the local server, which cannot run while the Mac
// sleeps. One power assertion, held for the hour before a due routine and
// while a run is in flight, plugged in only; the server says when.
const routineWake = createRoutineWakeHold({
  fetchStatus: () => (serverReady
    ? fetch(`http://127.0.0.1:${SERVER_PORT}/api/routines/wake`, { signal: AbortSignal.timeout(5_000), redirect: "error", credentials: "omit" })
      .then((response) => (response.ok ? response.json() : null))
    : Promise.resolve(null)),
  isOnBattery: () => {
    try {
      return powerMonitor.isOnBatteryPower();
    } catch {
      return false;
    }
  },
  blocker: keepAwakeBlocker,
  settings: () => routineWakeSettings(app.getPath("userData")),
  log: (line) => slog(line),
});

// Each step of the packaged boot is written to server.log, so a startup that
// stalls on someone's machine says where in the log they send us, and the
// loading screen shows the step it is on.
const startupClock = Date.now();
function startupPhase(phase) {
  slog(`startup: ${phase} (+${Date.now() - startupClock}ms)`);
}

function slog(line) {
  try {
    desktopLog ??= createRotatingLog(path.join(LOG_DIR, "server.log"));
    desktopLog.write(`[${new Date().toISOString()}] ${line}\n`);
  } catch {
    /* logging must never break startup */
  }
}

const recordDesktopCrash = createDesktopCrashRecorder({
  fs,
  platform: process.platform,
  logDir: LOG_DIR,
  logFile: DESKTOP_CRASH_LOG,
  maxBytes: DESKTOP_CRASH_LOG_MAX_BYTES,
  formatRecord: formatDesktopCrashRecord,
});

// uncaughtExceptionMonitor observes Node's fatal path without converting it
// into a handled exception. In particular, an unhandled rejection still
// follows Node's normal exit behaviour after its metadata is persisted.
installDesktopCrashListeners({
  appTarget: app,
  processTarget: process,
  record: recordDesktopCrash,
  isShuttingDown: () => desktopShutdownStarted,
  mainWebContents: () => mainPage(),
});

// ── managed companion connection ───────────────────────────────────────
// The account service provisions each desktop's managed tunnel. Only the
// endpoint is public state. The connector token stays in credentials.bin and
// is passed to cloudflared through a private token file by the lifecycle
// module — never through IPC, argv, the environment, or logs.
let managedCompanionConnector = null;
let companionAccountService = null;
let companionDesiredThisLaunch = false;
let companionLaunchGeneration = 0;
let advertisementTransition = Promise.resolve();

/** The one serialized credential mutation hook. Account onboarding and every
 * other runtime credential writer share this state, so persisting a tunnel
 * token can never overwrite an API key saved at the same time (or vice
 * versa). */
export async function updateSecureCredentialDocument(derive, afterPersist) {
  if (!secureCredentialState) throw new Error("Secure credentials are not ready");
  try {
    return await secureCredentialState.update(derive, afterPersist);
  } finally {
    secureCredentials = secureCredentialState.read();
  }
}

async function ensurePhoneSecretIdentity() {
  const existing = readPhoneSecretIdentity(secureCredentialState?.read() ?? secureCredentials);
  if (existing) {
    phoneSecretIdentity = existing;
    return existing;
  }
  try {
    const created = await createPhoneSecretIdentity();
    await updateSecureCredentialDocument((credentials) =>
      withPhoneSecretIdentity(credentials, created),
    );
    phoneSecretIdentity = created;
    return created;
  } catch (error) {
    // Companion chat remains available. Pairing simply omits the public key,
    // and mobile cards explain that secure entry needs the desktop until the
    // OS credential store is available on a later launch.
    phoneSecretIdentity = null;
    slog(`phone credential key unavailable: ${error?.message ?? error}`);
    return null;
  }
}

/** One random key per installation for the server's encrypted MCP sign-in
 * vault (server/mcp/mcp-oauth.ts), kept in the OS-encrypted credential store. */
async function ensureMcpOAuthKey() {
  const current = secureCredentialState?.read() ?? secureCredentials;
  if (typeof current?.mcpOAuthKey === "string" && /^[0-9a-f]{64}$/.test(current.mcpOAuthKey)) return;
  try {
    const key = randomBytes(32).toString("hex");
    await updateSecureCredentialDocument((credentials) =>
      typeof credentials.mcpOAuthKey === "string" && /^[0-9a-f]{64}$/.test(credentials.mcpOAuthKey)
        ? credentials
        : { ...credentials, mcpOAuthKey: key },
    );
  } catch (error) {
    // MCP sign-in reports the store as unavailable until a later launch.
    slog(`MCP sign-in key unavailable: ${error?.message ?? error}`);
  }
}

function publicManagedCompanionState() {
  const access = managedCompanionTunnelAccess(secureCredentials);
  const status = managedCompanionConnector?.getStatus();
  if (status) {
    const publicState = {
      status: status.status,
      configured: status.configured,
      ready: status.ready,
    };
    if (status.endpoint) publicState.url = status.endpoint;
    if (status.retryInMs) publicState.retryInMs = status.retryInMs;
    if (status.error) publicState.error = status.error;
    return publicState;
  }
  return access
    ? { status: "stopped", configured: true, ready: false, url: access.endpoint }
    : { status: "unconfigured", configured: false, ready: false };
}

function decorateDesktopCompanionState(state) {
  // The panel polls this state, so a sidecar that exited on its own releases
  // the blocker within one poll instead of keeping the computer awake forever.
  syncCompanionKeepAwake(state.enabled && !state.error, state.keepAwake === true);
  return { ...state, managedConnection: publicManagedCompanionState() };
}

async function desktopCompanionState() {
  return decorateDesktopCompanionState(await companionState());
}

function companionLaunchOptions(hostedUrl = null) {
  return {
    resourcesPath: process.resourcesPath,
    harnessPort: SERVER_PORT,
    mutationToken: companionMutationToken,
    hostedUrl,
    // Only an embedded server receives the private half over its utility
    // port. A dev server launched in another terminal cannot decrypt, so it
    // must not advertise a public key and strand the phone on a dead path.
    secretPublicKey: app.isPackaged && serverProc ? phoneSecretIdentity?.publicKey ?? null : null,
    log: slog,
  };
}

function ensureManagedCompanionConnector() {
  if (managedCompanionConnector) return managedCompanionConnector;
  managedCompanionConnector = createManagedCompanionTunnel({
    binaryPath: resolveCloudflaredBinary({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath(),
    }),
    guardianEntry: resolveManagedCompanionGuardian({ appPath: app.getAppPath() }),
    runtimeExecutable: process.execPath,
    runtimeRoot: path.join(app.getPath("userData"), "managed-companion-tunnel"),
    onChange: (status) => {
      slog(`managed companion connection ${status.status}`);
      if (!companionDesiredThisLaunch) return;
      void reconcileCompanionAdvertisement(status.ready ? status.endpoint : null);
    },
    log: slog,
  });
  return managedCompanionConnector;
}

/** Publish a hosted address only after its connector has passed public health
 * verification. Updating the owned sidecar in place preserves the exact
 * private origin generation and cannot invalidate an open pairing window. */
function reconcileCompanionAdvertisement(
  endpoint,
  ownedGeneration = companionLaunchGeneration,
) {
  const normalizedEndpoint = endpoint || null;
  const work = advertisementTransition.then(async () => {
    if (
      ownedGeneration !== companionLaunchGeneration ||
      !companionDesiredThisLaunch ||
      !companionRunning() ||
      companionAdvertisedHostedUrl() === normalizedEndpoint
    ) {
      return desktopCompanionState();
    }
    const updated = await setCompanionHostedUrl(normalizedEndpoint);
    return { ...updated, managedConnection: publicManagedCompanionState() };
  });
  advertisementTransition = work.then(
    () => {},
    () => {},
  );
  return work;
}

async function startManagedCompanionConnection({ waitForVerification = true } = {}) {
  if (companionAccountCleanupPending(secureCredentials)) {
    return publicManagedCompanionState();
  }
  const access = managedCompanionTunnelAccess(secureCredentials);
  if (!access) return publicManagedCompanionState();
  const target = companionOriginTarget();
  if (!target) return publicManagedCompanionState();
  const operation = ensureManagedCompanionConnector().start({ ...access, originTarget: target });
  if (!waitForVerification) {
    void operation.catch(() => {});
    return publicManagedCompanionState();
  }
  const status = await operation;
  await reconcileCompanionAdvertisement(status.ready ? status.endpoint : null);
  return publicManagedCompanionState();
}

async function startDesktopCompanion({ waitForHosted = true, remember = true } = {}) {
  // Every way of turning the companion on (the switch, Tailscale's "Turn on
  // and check", launch auto-start) passes here.
  const refusal = managedRemoteAccessRefusal();
  if (refusal) throw new Error(refusal);
  companionDesiredThisLaunch = true;
  companionLaunchGeneration += 1;
  // Direct LAN comes up first. The hosted endpoint is added in place only
  // after the guardian has verified the public route to this exact sidecar.
  const localState = await startCompanion(companionLaunchOptions());
  if (!localState.enabled || localState.error) {
    companionDesiredThisLaunch = false;
    return desktopCompanionState();
  }
  if (remember) rememberCompanionEnabled(true);
  await startManagedCompanionConnection({ waitForVerification: waitForHosted });
  return desktopCompanionState();
}

async function stopDesktopCompanion({ remember = true } = {}) {
  companionDesiredThisLaunch = false;
  companionLaunchGeneration += 1;
  if (remember) rememberCompanionEnabled(false);
  syncCompanionKeepAwake(false, false);
  await managedCompanionConnector?.stop();
  await stopCompanion();
  return desktopCompanionState();
}

async function refreshDesktopCompanionTailscale() {
  if (!companionRunning()) {
    // `remember: false`: the private network is the way in being turned on here, and the
    // single-switch memory would also put Same Wi-Fi on, which the person never asked for.
    // companionRefreshTailscale remembers the route itself, with the name it just checked.
    const started = await startDesktopCompanion({ waitForHosted: false, remember: false });
    if (!started.enabled || started.error) return started;
  }
  return decorateDesktopCompanionState(await companionRefreshTailscale());
}

setCompanionLifecycleListener(({ expected, pid }) => {
  if (expected) return;
  slog(`owned companion exited unexpectedly pid=${pid ?? "unknown"}`);
  companionDesiredThisLaunch = false;
  companionLaunchGeneration += 1;
  syncCompanionKeepAwake(false, false);
  // stop() invalidates the guardian's owner pipe synchronously, before the
  // sidecar module removes this generation's private socket.
  void managedCompanionConnector?.stop().catch(() => {});
});

/** Account sign-out must stop advertising the hosted route before it asks
 * the control plane to revoke anything, but it must not erase the retry
 * credentials until that remote cleanup is durably scheduled. */
async function stopManagedCompanionEndpointLocally() {
  await managedCompanionConnector?.stop();
  if (companionDesiredThisLaunch) await reconcileCompanionAdvertisement(null);
  return publicManagedCompanionState();
}

async function activatePersistedManagedCompanionEndpoint() {
  if (companionDesiredThisLaunch) {
    return startManagedCompanionConnection({ waitForVerification: true });
  }
  return publicManagedCompanionState();
}

function installationDisplayName() {
  const hostname = [...os.hostname()]
    .filter((character) => character.codePointAt(0) >= 32 && character.codePointAt(0) !== 127)
    .join("")
    .trim();
  return hostname.slice(0, 80) || "This computer";
}

function ensureCompanionAccountService() {
  if (companionAccountService) return companionAccountService;
  const baseURL = resolveCompanionControlPlaneURL({
    isPackaged: app.isPackaged,
    environment: process.env,
  });
  let client = null;
  if (baseURL) {
    try {
      client = createControlPlaneClient({ baseURL });
    } catch {
      // An invalid explicit override disables hosted access. Direct LAN,
      // Bonjour, and Tailscale pairing remain completely independent.
    }
  }
  companionAccountService = createCompanionAccountService({
    client,
    readCredentials: () => secureCredentialState?.read() ?? secureCredentials,
    updateCredentials: updateSecureCredentialDocument,
    identity: {
      name: installationDisplayName(),
      platform:
        process.platform === "win32"
          ? "windows"
          : process.platform === "darwin"
            ? "darwin"
            : "linux",
      appVersion: app.getVersion().slice(0, 64),
    },
    newClientInstanceId: randomUUID,
    activatePersistedEndpoint: activatePersistedManagedCompanionEndpoint,
    stopManagedEndpoint: stopManagedCompanionEndpointLocally,
    managedConnectionState: publicManagedCompanionState,
    companionIsOn: () => companionDesiredThisLaunch,
    // Retry capacity/transient setup failures with backoff, and re-provision a
    // reclaimed endpoint behind the same address without a new sign-in.
    autoRecover: true,
    // The failure code and support reference reach server.log, and with it
    // the bug-report bundle.
    log: (line) => slog(line),
  });
  return companionAccountService;
}

// Everything the bug-report bundle needs. The config summary comes from the
// server's own booleans-only /api/config status (credentials are never
// echoed), and the log goes through the redactor in diagnostics.mjs — so the
// file is safe to paste into a public issue even if a future log line ever
// carried a secret.
async function gatherDiagnostics() {
  const serverStatus = await fetch(`http://127.0.0.1:${SERVER_PORT}/api/config`, {
    signal: AbortSignal.timeout(3_000),
  })
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null);
  const logPath = path.join(LOG_DIR, "server.log");
  const log = readSafeLogTail(logPath);
  const desktopLog = readSafeLogTail(DESKTOP_CRASH_LOG);
  const updaterLog = readSafeLogTail(path.join(LOG_DIR, "updater.log"));
  return buildDiagnosticsReport({
    appInfo: {
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron,
      node: process.versions.node,
      packaged: app.isPackaged,
      uptimeSeconds: Math.round(process.uptime()),
    },
    configSummary: serverStatus ?? {},
    desktopLogTail: desktopLog?.tail ?? "",
    updaterLogTail: updaterLog?.tail ?? "",
    logTail: log?.tail ?? "",
  });
}

// Set by startServerPackaged: true only when every failing candidate port was
// taken by another process — decides which error-page message renders.
let serverStartConflictOnly = false;





/** Run one private cleanup request at most once and acknowledge only after
 * Chromium confirms its session data is gone. Duplicate retries join the
 * same promise; a retry whose success ACK was lost receives a cached ACK. */

function syncPhoneSecretKey(proc) {
  const message = phoneSecretPrivateKeyMessage(phoneSecretIdentity);
  if (!message) return;
  try {
    proc.postMessage(message);
  } catch (error) {
    slog(`phone credential key sync failed: ${error?.message ?? error}`);
  }
}

function ensureManagedDesktop() {
  if (managedDesktop) return managedDesktop;
  if (!app.isPackaged || desktopRemoteAccess) throw new Error("Organization sign-in requires the installed desktop app running on this computer.");
  const encryption = {
    available: async () => (await keychainReady, await safeStorage.isAsyncEncryptionAvailable()) &&
      (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text"),
    encrypt: value => safeStorage.encryptStringAsync(value),
    decrypt: value => safeStorage.decryptStringAsync(value),
  };
  const store = createManagedDesktopStore({ file: path.join(app.getPath("userData"), "company-connection.bin"), encryption });
  // Only what the Admin's library capability delivers, verified in main and
  // relayed to the local runtime; never to a remote server's pages.
  orgLibrary = createOrgLibrary({
    dataDir: path.join(desktopDataDir(), "org-library"),
    store: createManagedDesktopStore({ file: path.join(app.getPath("userData"), "company-library.bin"), encryption }),
    fetchBytes: (route, maxBytes, options) => managedDesktop.fetchLibraryBytes(route, maxBytes, options),
    relay: library => managedDesktopRelay.sendLibrary(serverProc, library),
    appVersion: app.getVersion(),
    log: message => slog(message),
  });
  managedDesktop = createManagedDesktopClient({
    store, platform: process.platform, deviceName: os.hostname().slice(0, 100) || "My computer",
    applyConnection: connection => managedDesktopRelay.send(serverProc, connection),
    // The organisation's read-only policy overlay; the runtime keeps it in memory.
    applyPolicy: policy => managedDesktopRelay.sendPolicy(serverProc, policy),
    migrateIdentity: identity => managedDesktopRelay.sendIdentity(serverProc, identity),
    library: orgLibrary,
    appVersion: app.getVersion(),
    openBrowser: url => shell.openExternal(url),
    onState: state => {
      // Losing company access (sign-out, expiry, revocation, a lapsed licence)
      // pauses daily backups; the schedule clears itself only when a different
      // organisation or account connects. An Admin without backup storage ends it.
      // license-expired repeats every heartbeat; an upload in flight stops, nothing else changes.
      if (state.status === "license-expired") companyBackupController?.abort();
      const lost = ["signed-out", "reauth-required"].includes(state.status), withoutStorage = state.status === "connected" && !state.cloudBackups;
      if (lost || withoutStorage) {
        companyBackupConfigurationRevision++;
        companyBackupController?.abort();
        preparedCompanyRestore = null;
        if (withoutStorage) void companyBackupSchedule?.forget().catch(() => {});
        publishCompanyBackupState({ busy: Boolean(companyBackupController) });
      }
      companyBackupSchedule?.reconcile();
      // Remote pages never receive local identity events, even if they were
      // loaded in this window after an earlier local subscription.
      // Personal's page hears it, in the window or in its view, on screen or not.
      const local = localPage();
      if (local && local.mainFrame.url.startsWith(`${rendererOrigin()}/`) && !desktopRemoteAccess) {
        local.send("organization:state-changed", state);
      }
    },
  });
  companyBackupSchedule = createCompanyBackupSchedule({
    store: createManagedDesktopStore({ file: path.join(app.getPath("userData"), "company-backup-schedule.bin"), encryption }),
    scope: companyBackupScope,
    run: async (signal, scope) => {
      if (companyBackupController || preparedCompanyRestore || companyRestoreCommitting || desktopShutdownStarted) throw companyBackupDeferred();
      const proc = serverProc;
      const status = await localBackupStatus(proc);
      if (status.busy || status.pendingRestore) throw companyBackupDeferred();
      const clientState = await collectCompanyBackupClientState(signal, scope, proc);
      signal.throwIfAborted();
      const current = companyBackupScope();
      if (!current || current.key !== scope.key || current.generation !== scope.generation || proc !== serverProc || preparedCompanyRestore || companyRestoreCommitting) throw companyBackupDeferred();
      return runCompanyBackup("backup", { clientState }, { signal, scope });
    },
    onState: schedule => publishCompanyBackupState({ ...companyBackupState, schedule }),
  });
  return managedDesktop;
}

function companyBackupScope() {
  if (desktopShutdownStarted || desktopRemoteAccess || !serverReady || !serverProc || activeEnvironment(environmentsState)) return null;
  const client = managedDesktop, connection = client?.connection(), state = client?.state();
  if (!connection || state?.status !== "connected" || !state.cloudBackups || connection.expiresAt <= Date.now()) return null;
  // One person, one organisation, one data folder: re-enrolling this computer
  // (a new deviceId) keeps the same daily schedule, and a schedule saved by an
  // earlier version (whose key included a deviceId) is adopted, not forgotten.
  const dataDir = path.resolve(desktopDataDir());
  return { key: JSON.stringify([connection.portalOrigin, connection.organizationId, connection.email, dataDir]),
    // Any enrollment of this same person, organisation and folder, whatever its
    // deviceId: a credential that expired before the upgrade still carries over.
    adopts: saved => {
      try {
        const value = JSON.parse(saved);
        return Array.isArray(value) && value.length === 5 && typeof value[3] === "string" && value[0] === connection.portalOrigin &&
          value[1] === connection.organizationId && value[2] === connection.email && value[4] === dataDir;
      } catch { return false; }
    },
    generation: client.backupGeneration() };
}

function companyBackupDeferred() {
  return Object.assign(new Error("Wait for this installation to be available for its daily backup."), { code: "workspace_busy" });
}

function collectCompanyBackupClientState(signal, scope, proc) {
  const win = mainWindow, contents = localPage(), frame = contents?.mainFrame;
  if (companyBackupClientStateRequest || !win || win.isDestroyed() || desktopRemoteAccess || activeEnvironment(environmentsState) ||
      !frame?.url.startsWith(`${rendererOrigin()}/`)) return Promise.reject(companyBackupDeferred());
  return new Promise((resolve, reject) => {
    const requestId = randomUUID();
    const finish = (error, value) => {
      if (companyBackupClientStateRequest?.requestId !== requestId) return;
      companyBackupClientStateRequest = null;
      clearTimeout(timer); signal.removeEventListener("abort", abort);
      if (error) reject(error); else resolve(value);
    };
    const abort = () => finish(companyBackupDeferred());
    const timer = setTimeout(abort, 10_000); timer.unref?.();
    companyBackupClientStateRequest = { requestId, win, contents, frame, url: frame.url, scope, proc, finish };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) { abort(); return; }
    try { contents.send("company-backups:collect-client-state", { requestId }); }
    catch { abort(); }
  });
}

function receiveCompanyBackupClientState(event, input) {
  const pending = companyBackupClientStateRequest;
  if (!pending || input?.requestId !== pending.requestId || event.sender !== pending.contents || event.senderFrame !== pending.frame) return;
  const scope = companyBackupScope();
  if (pending.win !== mainWindow || mainWindow.isDestroyed() || pending.contents !== localPage() || pending.url !== pending.frame.url ||
      !workspaceSenderAllowed(event, pending.contents, environmentsState, rendererOrigin()) ||
      procUnavailable() || !scope || scope.key !== pending.scope.key || scope.generation !== pending.scope.generation) {
    pending.finish(companyBackupDeferred()); return;
  }
  function procUnavailable() { return pending.proc !== serverProc || !serverReady || desktopRemoteAccess || desktopShutdownStarted; }
  const value = input.clientState;
  if (input.unavailable || !value || typeof value !== "object" || Array.isArray(value) ||
      Object.values(value).some(entry => typeof entry !== "string") || Buffer.byteLength(JSON.stringify(value)) > 2 * 1024 ** 2) {
    pending.finish(companyBackupDeferred()); return;
  }
  pending.finish(null, Object.fromEntries(Object.entries(value)));
}

function publishCompanyBackupState(value) {
  companyBackupState = { ...value, ...(companyBackupSchedule ? { schedule: companyBackupSchedule.state() } : {}) };
  const local = localPage();
  if (local && !desktopRemoteAccess && local.mainFrame.url.startsWith(`${rendererOrigin()}/`)) local.send("company-backups:state-changed", companyBackupState);
}

function localBackupRequest(proc, route, init = {}) {
  if (!proc || proc !== serverProc || !serverReady || !/^\/api\/workspace-backup\/(?:status|export|upload|preview|restore|download\/[A-Za-z0-9_-]+)$/.test(route)) {
    throw new Error("This installation changed. Start this backup operation again.");
  }
  return fetch(`http://127.0.0.1:${SERVER_PORT}${route}`, { ...init, redirect: "error", credentials: "omit",
    headers: { ...Object.fromEntries(new Headers(init.headers)), [DESKTOP_MUTATION_HEADER]: desktopMutationToken } });
}

async function localBackupStatus(proc) {
  const response = await localBackupRequest(proc, "/api/workspace-backup/status", { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error("Local backup status is unavailable. Try again when this installation is ready.");
  const status = await response.json();
  if (proc !== serverProc || typeof status.busy !== "boolean" || typeof status.pendingRestore !== "boolean") throw new Error("This installation changed. Check backup status again.");
  return status;
}

async function runCompanyBackup(kind, input, scheduled = null) {
  if (companyBackupController || companyRestoreCommitting || desktopShutdownStarted || (scheduled && preparedCompanyRestore)) throw companyBackupDeferred();
  const client = ensureManagedDesktop(), connection = client.connection();
  if (!connection || !client.state().cloudBackups) throw new Error("Connect your organization and ask its administrator to enable cloud backups first.");
  const generation = client.backupGeneration();
  if (scheduled) {
    scheduled.signal.throwIfAborted();
    const scope = companyBackupScope();
    if (!scope || scope.key !== scheduled.scope.key || scope.generation !== scheduled.scope.generation) throw companyBackupDeferred();
  }
  const proc = serverProc, controller = new AbortController();
  const cancelScheduled = () => controller.abort();
  scheduled?.signal.addEventListener("abort", cancelScheduled, { once: true });
  const deadline = setTimeout(() => controller.abort(), 2 * 60 * 60_000); deadline.unref?.();
  companyBackupController = controller;
  preparedCompanyRestore = null;
  publishCompanyBackupState({ busy: true, kind });
  const progress = progress => publishCompanyBackupState({ busy: true, kind, progress });
  try {
    const status = await localBackupStatus(proc);
    if (status.pendingRestore) {
      publishCompanyBackupState({ busy: false, pendingRestore: true });
      throw new Error("Restart Sagax to finish the pending restore before starting another backup operation.");
    }
    if (status.busy) throw companyBackupDeferred();
    const transfers = createCompanyBackups({
      tempRoot: path.join(app.getPath("temp"), "openmaus-company-backups"),
      localRequest: (route, init) => localBackupRequest(proc, route, init),
      portalRequest: (route, options) => client.requestBackup(route, { ...options, generation }),
      availableBytes: async temporary => {
        const volumes = await Promise.all([fs.promises.statfs(temporary), fs.promises.statfs(desktopDataDir())]);
        return Math.min(...volumes.map(volume => volume.bavail * volume.bsize));
      },
    });
    const result = kind === "backup" ? await transfers.backup({ ...input, appVersion: app.getVersion() }, controller.signal, progress)
      : await transfers.prepareRestore(input, controller.signal, progress);
    controller.signal.throwIfAborted();
    if (proc !== serverProc || client.backupGeneration() !== generation || client.connection()?.deviceId !== connection.deviceId) throw new Error("This installation or its organization connection changed.");
    if (kind === "restore") preparedCompanyRestore = { id: result.id, proc, deviceId: connection.deviceId };
    publishCompanyBackupState({ busy: false, ...(kind === "backup" ? { lastBackupAt: Date.now() } : {}) });
    return result;
  } catch (error) {
    const message = controller.signal.aborted ? "Cloud backup cancelled. This installation has not been replaced."
      : error?.name === "CompanyBackupError" ? error.message : "Cloud backup could not complete. Check your organization connection and available disk space, then try again.";
    publishCompanyBackupState({ busy: false, pendingRestore: companyBackupState.pendingRestore, message });
    throw Object.assign(new Error(message), error?.code === "workspace_busy" ? { code: "workspace_busy" } : {});
  } finally {
    clearTimeout(deadline);
    scheduled?.signal.removeEventListener("abort", cancelScheduled);
    if (companyBackupController === controller) companyBackupController = null;
  }
}

/** The page that embeds a YouTube player whose request carries no referrer:
 * the window that sent it, else the main window (a request passed on by
 * bundled-ui.cjs on an organization server; every window of the default
 * session shows that same server's origin, so the main window names it). */
function youtubeEmbedderPage(details) {
  try {
    const own = details.webContents?.getURL?.();
    if (own) return own;
  } catch {}
  try {
    const page = mainPage();
    if (page) return page.getURL();
  } catch {}
  return null;
}

// A session holds one onBeforeSendHeaders listener, so both rules live in
// it: the mutation capability (packaged builds only) and the Referer of the
// YouTube player in the chat (electron/youtube-referer.mjs, every build).
function installRequestHeaderRules({ mutationHeader }) {
  // a request redirected toward the server from another address never
  // carries the capability (electron/desktop-owner-request.mjs)
  const redirects = createRedirectLedger();
  session.defaultSession.webRequest.onBeforeRedirect((details) => redirects.noteRedirect(details, SERVER_PORT));
  // each id is forgotten when its request ends, never earlier
  requestEndHub.subscribe((_kind, details) => redirects.forget(details));
  session.defaultSession.webRequest.onCompleted((details) => requestEndHub.dispatch("completed", details));
  session.defaultSession.webRequest.onErrorOccurred((details) => requestEndHub.dispatch("error", details));
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    if (isYoutubeEmbedUrl(details.url)) {
      callback({ requestHeaders: withYoutubeEmbedReferer(details, () => youtubeEmbedderPage(details)) });
      return;
    }
    // http: and ws: alike: a browser's WebSocket handshake needs the header
    // too, since the server refuses browsers without it (upstream).
    // Only the app's own requests to its server carry it, never a load that
    // message content or another origin's frame aims at the same port
    // (electron/desktop-owner-request.mjs).
    let ownsTarget = false;
    try {
      ownsTarget = mutationHeader && serverReady && isAppServerRequest(details, SERVER_PORT, redirects);
    } catch {}
    if (!ownsTarget) {
      callback({ requestHeaders: details.requestHeaders });
      return;
    }
    callback({
      requestHeaders: {
        ...details.requestHeaders,
        [DESKTOP_MUTATION_HEADER]: desktopMutationToken,
      },
    });
  });
}

const savePhoneSecretOnce = createPhoneSecretSaveCoordinator((target, value) =>
  saveWorkspaceCredential(target, value),
);

function receivePhoneSecretSave(proc, rawMessage) {
  const request = decodePhoneSecretSaveRequest(rawMessage);
  if (!request) return false;
  void savePhoneSecretOnce(request).then((result) => {
    try {
      proc.postMessage(result);
    } catch (error) {
      slog(`phone credential save result failed: ${error?.message ?? error}`);
    }
  });
  return true;
}

// The supervisor spends the pending claim before publishing the port.
function adoptKeptChild(proc, port, listening) {
  return adoptWhenReady({
    proc, port, listening,
    bootTimeoutMs: SERVER_LISTENING_GRACE_MS,
    listeningGraceMs: SERVER_LISTENING_GRACE_MS,
    capability: { token: desktopMutationToken, companionToken: companionMutationToken },
    isCurrent: () => serverSupervisor.pendingChild() === proc,
    isShuttingDown: () => desktopShutdownStarted,
    adopt: serverSupervisor.adoptPending,
    log: slog,
    onChildReadable: () => localComputerGrant.attach(proc),
  }).catch((error) => {
    slog(`late server probe failed: ${error.message}`);
    return "failed";
  }).then((outcome) => {
    if (outcome === "failed" && serverSupervisor.pendingChild() === proc) serverSupervisor.giveUp();
    return outcome;
  });
}

async function startServerOn(port, dataDir = runningDataDir ?? startupEnvironmentDir(environmentsState, desktopDataDir())) {
  if (desktopShutdownStarted) return { proc: null, abort: true };
  // Even a switch-claimed child still owns its port and data directory.
  if (serverSupervisor.ownedChild()) return { proc: null, abort: true, pending: true };
  // A bootstrap beside index.js that turns on Node's compile cache for this
  // child, so a relaunch skips recompiling the server bundle.
  const { entry, compileCacheDir } = serverChildLaunch({
    resourcesPath: process.resourcesPath,
    userData: app.getPath("userData"),
  });
  const childEnv = serverChildEnvironment({
    dataDir,
    port,
    resourcesPath: process.resourcesPath,
    appVersion: app.getVersion(),
    userData: app.getPath("userData"),
    language: recoveryLanguage(),
    credentialStoreStatus: credentialStoreUnavailable ? "unavailable" : "ok",
    credentialEnv: workspaceCredentialEnv(secureCredentials),
    mcpOAuthKey: secureCredentials.mcpOAuthKey,
    leaseEnv: desktopDataDirLease.utilityServerLeaseEnvironment(),
    launchId: desktopLaunchId,
    vaultKeyReset: lastCredentialReset(listUserDataNames(CREDENTIALS_FILE)),
  });
  // Set here or not at all, never inherited from the launching shell. The
  // bootstrap removes it before the server runs, so nothing the server
  // spawns sees it.
  delete childEnv.SAGAX_SERVER_COMPILE_CACHE;
  if (compileCacheDir) childEnv.SAGAX_SERVER_COMPILE_CACHE = compileCacheDir;
  slog(`fork ${entry} port=${port}`);
  const proc = utilityProcess.fork(entry, [], {
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let resolveServerExit;
  utilityServerExits.set(proc, new Promise((resolve) => {
    resolveServerExit = resolve;
  }));
  const listening = listeningSignal();
  proc.stdout?.on("data", (d) => {
    listening.hear(String(d));
    slog(`[out] ${String(d).trimEnd()}`);
  });
  proc.stderr?.on("data", (d) => slog(`[err] ${String(d).trimEnd()}`));
  // The packaged server opens its port before it loads (desktop-entry.mjs,
  // server/early-listener.ts) and says so on its private parent port: that
  // is this child, on this port, so the window can open now. Its requests
  // wait in the port until the server answers them.
  let portOpen = false;
  let resolvePortOpen;
  const portOpened = new Promise((resolve) => { resolvePortOpen = resolve; });
  proc.on("message", (message) => {
    if (!serverSupervisor.isCurrent(proc)) return;
    if (message?.type === "offline:submit") return void ownerIdentitySync.submit(message);
    // Only on this computer's own data folder: a named environment that
    // fails while it loads must still fail the boot, so startup falls back
    // to the default folder (startServerPackaged's caller) as before.
    if (message?.type === "sagax:server-port-open" && message.port === port && !portOpen && dataDir === desktopDataDir()) {
      portOpen = true;
      slog(`port ${port} open, the server is loading`);
      installBootUi(port);
      resolvePortOpen({ outcome: "ready", earlyListener: true });
      return;
    }
    try {
      if (trustedApprovalMode.receive(proc, message)) return;
      if (managedDesktopRelay.receive(proc, message)) return;
      if (orgLibrary?.receive(message)) return;
      if (receivePhoneSecretSave(proc, message)) return;
    } catch (error) {
      slog(`desktop private sync rejected: ${error?.message ?? error}`);
    }
  });
  proc.once("spawn", () => {
    slog(`spawned pid=${proc.pid}`);
    if (!serverSupervisor.isCurrent(proc)) return;
    syncDesktopMutationToken(proc, { token: desktopMutationToken, companionToken: companionMutationToken }, (line) => slog(line));
    syncPhoneSecretKey(proc);
    localComputerGrant.attach(proc);
    agentSessions.publish(proc);
  });
  let exited = false;
  proc.once("exit", (code) => {
    exited = true;
    localComputerGrant.detach(proc);
    trustedApprovalMode.rejectProcess(proc);
    managedDesktopRelay.rejectProcess(proc);
    resolveServerExit();
    slog(`exited code=${code}`);
  });
  serverSupervisor.watch(proc);
  // wait for the port to answer (fresh machine: first boot writes data dirs).
  // Identity check is by PID: a dev harness server has the same API shape,
  // so only the child we actually forked (matching pid + static serving)
  // counts as ours.
  // The budget is wall-clock, not a fixed poll count: a healthy boot can take
  // well past 20s on cold machines or when pre-listen network calls stall
  // (issue #506), and reaping an about-to-listen child reads to the user as
  // "something else is using its ports" even though nothing was on them.
  // The probe itself is deadline-bounded (a hung health endpoint cannot wedge
  // us here forever) and reports WHY it gave up, so the error page can tell
  // port conflict apart from slow startup.
  const probe = pollServerIdentity({
    port,
    // Getter, not value: proc.pid stays undefined until the async `spawn`
    // event fires, and capturing it here would make the probe judge our own
    // child a "foreign owner" on its first health answer.
    pid: () => proc.pid,
    bootTimeoutMs: SERVER_BOOT_TIMEOUT_MS,
    isExited: () => exited || desktopShutdownStarted,
    // A child that printed its listening line is alive and only slow to answer
    // /api/health: give it a grace instead of reaping it at the 60 s deadline.
    isListening: listening.heard,
    listeningGraceMs: SERVER_LISTENING_GRACE_MS,
  });
  // Main's own time-boxed calls to the server (refreshSharedComputersAllowed)
  // wait for this, not for the open port.
  localServerAnswering = probe.then(() => undefined, () => undefined);
  // Mutation capability and this computer's grant are re-sent once the child
  // can read (electron/server-boot-probe.mjs): the spawn post races its
  // listener. A refusal fails a health-ready boot, and is only logged when
  // the early listener already opened the window.
  const answered = await Promise.race([portOpened, probe]);
  const identity = await authorizeDesktopServerBoot({
    proc, port, probe, identity: answered, log: (line) => slog(line),
    capability: { token: desktopMutationToken, companionToken: companionMutationToken },
    isCurrent: () => serverSupervisor.isCurrent(proc) && !serverSupervisor.isClaimed(proc),
    shuttingDown: () => desktopShutdownStarted,
    onChildReadable: () => localComputerGrant.attach(proc),
  });
  if (serverSupervisor.isClaimed(proc)) return { proc: null, abort: true };
  if (identity.outcome === "ready" && serverSupervisor.isCurrent(proc)) return { proc };
  slog(bootFailureMessage(port, identity));
  // #6833: a child that is only slow stays the owned server. Stopping it, or
  // reporting recovery exhausted when the stop does not land, is the dialog
  // "The bot server stopped" while the process later answers. A paused
  // supervisor (an environment switch) still reaps the child it started.
  const keep = keepSlowBootChild(identity, {
    exited,
    current: serverSupervisor.isCurrent(proc),
    shuttingDown: desktopShutdownStarted,
    paused: serverSupervisor.isPaused(),
  });
  // A never-ready child would process a queued graceful stop on startup.
  if (!keep && (await stopUtilityServer(proc, { graceful: false }))) {
    return { proc: null, reason: identity.outcome };
  }
  const reason = keep ? identity.outcome : "stuck-child";
  if (serverSupervisor.isPaused() || !serverSupervisor.holdPending(proc)) {
    return { proc: null, reason, abort: true };
  }
  slog(`child on port ${port} is still running; waiting for its health answer`);
  const adoption = adoptKeptChild(proc, port, listening);
  return { proc: null, reason, abort: true, pending: true, adoption };
}

async function startServerPackaged() {
  startupPhase("starting the local server");
  const started = await startServerPackagedOnce();
  if (started.pending) return started;
  startupPhase(started ? "local server ready" : "local server failed to start");
  return started;
}

async function startServerPackagedOnce() {
  const lease = desktopDataDirLease;
  // two passes: a quit-and-reopen relaunch can race the dying instance's
  // server during teardown — one settle-and-retry covers it
  let everyPortForeignOwned = true;
  for (let attempt = 0; attempt < 2; attempt++) {
    let sawForeignOwner = false;
    for (const port of PACKAGED_SERVER_PORTS) {
      if (desktopShutdownStarted || serverSupervisor.isPaused() || lease !== desktopDataDirLease) return false;
      const started = await startServerOn(port);
      if (started.proc && serverSupervisor.ready(started.proc, port)) return true;
      if (started.pending) return started;
      if (started.abort) return false;
      // A child that exited or timed out is not evidence of a port conflict —
      // only "another process answered health checks" is.
      if (started.reason !== "foreign-owner") everyPortForeignOwned = false;
      else sawForeignOwner = true;
    }
    // The second pass exists for a dying previous instance still holding a
    // port. A child that crashed or never answered on every port will do the
    // same again: retrying only doubles the wait before the error page.
    if (!sawForeignOwner) break;
    await new Promise((r) => setTimeout(r, 2500));
  }
  serverStartConflictOnly = everyPortForeignOwned;
  return false;
}

// The page the window shows when the server never came up: the message and
// the log link live in electron/boot-error-page.mjs (#6833: moved, unchanged).
const buildErrorPage = ({ allPortsOccupied }) => buildBootErrorPage({ allPortsOccupied, serverLogPath: path.join(LOG_DIR, "server.log"), toHref: (value) => pathToFileURL(value).href });

// How long one packaged-server child gets to answer /api/health before the
// parent reaps it and tries the next port. Wall-clock, deliberately generous:
// first boots write data dirs and pre-listen network calls (workspace
// credentials) can stall a healthy child far past 20s on some machines,
// which used to surface as the misleading "ports are busy" page.
let cuaReady = Promise.resolve({ mode: "unavailable", reason: "not-started" });
const androidDevice = createAndroidDeviceController({ resourcesPath: process.resourcesPath });
const displayMediaGuard = createDisplayMediaGuard();
let displayMediaRequestCount = 0;

/** "fr" or "en" for the pages main draws itself. */
function recoveryLanguage() {
  try {
    return confirmLanguage(readDesktopLanguage(app.getPath("userData")), app.getLocale?.() ?? "");
  } catch {
    return "en";
  }
}

// The denied-lease message follows the app's language (the same flow as the
// pages main draws itself).
setWindowsLeaseLanguageProvider(() => recoveryLanguage());

/**
 * The main window's own page never stays on a raw error (2026-10-19: a
 * black window with "Not Found" after a Windows update). A main-frame load
 * of this app's page (the local server, or an organization server's page
 * drawn from this app's bundle) that answers an HTTP error, or that cannot
 * connect, is retried behind a loading page with a growing delay, then
 * replaced by an error page whose "Try again" loads it again
 * (electron/load-recovery.mjs). A remote server that cannot be reached at
 * all keeps its own handling (back to Local, did-fail-load below).
 */
function installLoadRecovery(win, contents = win.webContents) {
  const recovery = createLoadRecovery();
  let timer = null;
  // This page's own account (each account has its page), else the active one.
  const origins = () => {
    const list = [rendererOrigin()];
    const own = pageContexts?.originOf(contents);
    const remote = own && own !== rendererOrigin() ? { origin: own } : (contents === win.webContents ? activeRemote(environmentsState) : null);
    if (remote?.origin) list.push(remote.origin);
    return list;
  };
  const handle = (url, result, { network = false } = {}) => {
    if (win.isDestroyed() || contents.isDestroyed()) return;
    if (!isAppPage(url, origins())) return;
    const outcome = loadOutcome(result);
    if (outcome === "ok") {
      // A good load (or the server's own reload) ends any pending retry.
      clearTimeout(timer);
      recovery.reset();
      return;
    }
    if (outcome !== "retry") return;
    // A remote server nobody answers for is did-fail-load's (back to Local).
    if (network && new URL(url).origin !== rendererOrigin()) return;
    const step = recovery.next();
    const language = recoveryLanguage();
    clearTimeout(timer);
    if (step.kind === "give-up") {
      slog(`main window: ${new URL(url).origin} still failing after ${step.attempts} attempts (${result.httpStatus ?? result.errorCode}); showing the error page`);
      recovery.reset();
      // The local server may come back later: its onReady reloads this window.
      if (new URL(url).origin === rendererOrigin() && !serverReady) serverUnavailableWindows.add(contents === win.webContents ? win : contents);
      void contents.loadURL(loadErrorPage({ language, iconDataUrl: recoveryIconDataUrl(), retryUrl: url })).catch(() => {});
      return;
    }
    slog(`main window: ${new URL(url).origin} answered ${result.httpStatus ?? result.errorCode}; retry ${step.attempt} in ${step.delayMs} ms`);
    void contents.loadURL(loadingPage({ language, iconDataUrl: recoveryIconDataUrl() })).catch(() => {});
    timer = setTimeout(() => {
      // Never back to a workspace the person switched away from meanwhile.
      if (win.isDestroyed() || contents.isDestroyed() || !origins().includes(new URL(url).origin)) return;
      void contents.loadURL(url).catch(() => {});
    }, step.delayMs);
    timer.unref?.();
  };
  contents.on("did-navigate", (_event, url, httpResponseCode) => handle(url, { httpStatus: httpResponseCode }));
  contents.on("did-fail-load", (_event, errorCode, _description, validatedURL, isMainFrame) => {
    if (isMainFrame) handle(validatedURL, { errorCode }, { network: true });
  });
  if (contents === win.webContents) win.on("closed", () => clearTimeout(timer));
  else contents.once("destroyed", () => clearTimeout(timer));
}

function rendererOrigin() {
  return new URL(app.isPackaged || desktopRemoteAccess ? `http://127.0.0.1:${SERVER_PORT}` : DEV_URL).origin;
}

function respondToDisplayMediaRequest(callback, response) {
  const error = invokeDisplayMediaCallback(callback, response);
  // An empty response intentionally rejects the renderer request, and Electron
  // can surface that rejection by throwing from the callback. A selected
  // source should never fail delivery, so keep that path visible in logs.
  if (error && response.video) {
    console.error("[screen-preview] failed to deliver selected source:", error);
  }
}

function notifyDesktopViewer(open) {
  if (!desktopViewerOwner?.isDestroyed()) {
    desktopViewerOwner.send("desktop-viewer:state", { open, ...desktopViewerContext });
  }
}

function desktopViewerErrorPage(message, retryUrl) {
  const escape = (value) =>
    String(value)
      .replaceAll("&", "&amp;")
      .replaceAll('"', "&quot;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  return (
    "data:text/html;charset=utf-8," +
    encodeURIComponent(`<!doctype html><meta name="color-scheme" content="dark"><title>Desktop unavailable</title>
      <body style="margin:0;display:grid;place-items:center;height:100vh;background:#070707;color:#f5f5f5;font:14px -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif">
        <main style="max-width:420px;padding:32px;text-align:center"><h2 style="margin:0 0 10px;font-size:18px">Couldn't open the live desktop</h2>
        <p style="margin:0 0 20px;color:#a1a1aa;line-height:1.5">${escape(message)}</p>
        <a href="${escape(retryUrl)}" target="_blank" rel="noreferrer" style="display:inline-block;border-radius:9px;background:#fff;color:#111;padding:9px 14px;text-decoration:none;font-weight:600">Open in browser</a></main>
      </body>`)
  );
}

function openDesktopViewer(owner, rawUrl, rawTitle, contextId, lease, ownerContents = owner?.webContents) {
  if (!owner || owner.isDestroyed()) throw new Error("The Sagax window is unavailable");
  const url = desktopViewerUrl(rawUrl);
  const titleCandidate = Object.prototype.toString.call(rawTitle) === "[object String]" ? rawTitle.trim() : "";
  const title = titleCandidate ? titleCandidate.slice(0, 80) : "Live desktop";

  const nextContextId =
    Object.prototype.toString.call(contextId) === "[object String]" ? contextId.slice(0, 120) : null;

  // Desktop URLs contain rotating access tokens. A newly minted URL replaces
  // the old viewer instead of being retained anywhere after its window closes.
  // Clear the ref first so the old close handler leaves the new viewer alone.
  if (desktopViewerWindow && !desktopViewerWindow.isDestroyed()) {
    const previous = desktopViewerWindow;
    const previousOwner = desktopViewerOwner;
    const previousContext = desktopViewerContext;
    desktopViewerWindow = null;
    previous.destroy();
    if (previousContext.lease?.id !== lease?.id && previousOwner && !previousOwner.isDestroyed()) {
      previousOwner.send("desktop-viewer:state", { open: false, ...previousContext });
    }
  }
  desktopViewerOwner = ownerContents;
  desktopViewerContext = { contextId: nextContextId, lease };

  const viewer = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 760,
    minHeight: 520,
    parent: owner,
    // Not modal: the person still needs the app's "Hand control back" button
    // while the desktop is open. `parent` keeps it floating above the app.
    modal: false,
    show: false,
    title,
    icon: currentWindowIcon(),
    backgroundColor: "#070707",
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      // Keep provider cookies away from the app renderer and discard them on
      // app exit. The secret-bearing URL is sufficient to authenticate.
      partition: "openmausbot-desktop-viewer",
    },
  });
  desktopViewerWindow = viewer;
  const viewerOrigin = url.origin;

  // VNC needs rendering, keyboard/mouse input and WebSockets, plus the few
  // permission-gated input capabilities a viewer page asks for: keyboard and
  // pointer capture, the clipboard for paste, full screen. Those go to the
  // viewer's own origin only — never camera, microphone, geolocation,
  // notifications, USB, or any other privileged browser capability in this
  // remote-content window (see desktop-viewer-permissions.mjs).
  viewer.webContents.session.setPermissionCheckHandler((_webContents, permission, requestingOrigin) =>
    desktopViewerPermissionAllowed(permission, requestingOrigin, viewerOrigin),
  );
  viewer.webContents.session.setPermissionRequestHandler((webContents, permission, callback, details) =>
    callback(desktopViewerPermissionAllowed(permission, details?.requestingUrl || webContents.getURL(), viewerOrigin)),
  );

  // A child window floats above the app but does not take the keyboard until
  // it is focused: clicks land in the VNC canvas either way, keystrokes only
  // reach the key window. Left unfocused, typing "into the VM" lands in the
  // composer and ⌘1–9 switch bots while the mouse appears to work.
  viewer.once("ready-to-show", () => {
    if (viewer.isDestroyed()) return;
    viewer.show();
    viewer.focus();
    viewer.webContents.focus();
  });
  viewer.on("closed", () => {
    if (desktopViewerWindow !== viewer) return;
    desktopViewerWindow = null;
    // The panel drops its "viewer open" state and releases control on this.
    notifyDesktopViewer(false);
    desktopViewerOwner = null;
    desktopViewerContext = { contextId: null };
  });
  viewer.on("page-title-updated", (event) => {
    event.preventDefault();
    viewer.setTitle(title);
  });
  viewer.webContents.setWindowOpenHandler(({ url: target }) => {
    try {
      const external = desktopViewerUrl(target);
      void shell.openExternal(external.toString());
    } catch {
      // Ignore non-web and insecure URLs from the remote viewer.
    }
    return { action: "deny" };
  });
  viewer.webContents.on("will-navigate", (event, target) => {
    if (sameDesktopViewerOrigin(target, viewerOrigin)) return;
    event.preventDefault();
    try {
      void shell.openExternal(desktopViewerUrl(target).toString());
    } catch {
      // Keep privileged or malformed navigation out of the viewer.
    }
  });
  viewer.webContents.on("did-fail-load", (_event, code, description, failedUrl, isMainFrame) => {
    if (!isMainFrame || code === -3 || viewer.isDestroyed() || failedUrl.startsWith("data:")) return;
    void viewer.loadURL(desktopViewerErrorPage(description || "The viewer did not respond.", url.toString()));
  });

  notifyDesktopViewer(true);
  void viewer.loadURL(url.toString()).catch((error) => {
    if (viewer.isDestroyed()) return;
    void viewer.loadURL(desktopViewerErrorPage(error?.message ?? "The viewer did not respond.", url.toString()));
  });
  return true;
}

function ensureDesktopWorkspace(owner) {
  if (!owner || owner.isDestroyed()) throw new Error("The Sagax window is unavailable");
  if (desktopWorkspaceManager) {
    if (desktopWorkspaceOwner !== owner) {
      throw new Error("The two-desktop view belongs to another app window");
    }
    return desktopWorkspaceManager;
  }

  desktopWorkspaceOwner = owner;
  const manager = createDesktopWorkspaceManager({
    owner,
    createView: (options) => new WebContentsView(options),
    partitionPrefix: `openmausbot-desktop-workspace-${randomUUID()}`,
    // The page that opened the panes (Personal's, in the window or in its view).
    notify: (state) => {
      const page = desktopWorkspacePage;
      if (!owner.isDestroyed() && page && !page.isDestroyed()) page.send("desktop-workspace:state", state);
    },
  });
  desktopWorkspaceManager = manager;
  owner.once("closed", () => {
    manager.closeAll();
    if (desktopWorkspaceManager === manager) {
      desktopWorkspaceManager = null;
      desktopWorkspaceOwner = null;
    }
  });
  return manager;
}

/** The page whose panes are open, and the pages already watched: native
 * child views outlive the renderer DOM unless we explicitly tear them down.
 * Reloads, renderer crashes, owner destruction and a switch to another
 * account all close both panes without retaining their secret-bearing noVNC
 * URLs. */
let desktopWorkspacePage = null;
const desktopWorkspaceWatched = new WeakSet();
function watchDesktopWorkspacePage(page) {
  if (desktopWorkspaceWatched.has(page)) return;
  desktopWorkspaceWatched.add(page);
  page.on("did-start-navigation", (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace && desktopWorkspacePage === page) desktopWorkspaceManager?.closeAll();
  });
  page.on("render-process-gone", () => { if (desktopWorkspacePage === page) desktopWorkspaceManager?.closeAll(); });
}

function desktopWorkspaceForEvent(event, create = false) {
  const owner = mainWindow;
  if (!owner || owner.isDestroyed() || event.sender !== mainPage()) {
    throw new Error("The two-desktop view is available only to the main app window");
  }
  if (desktopWorkspaceManager && desktopWorkspaceOwner !== owner) {
    throw new Error("The two-desktop view belongs to another app window");
  }
  if (!create) return desktopWorkspacePage === event.sender ? desktopWorkspaceManager : null;
  if (desktopWorkspacePage && desktopWorkspacePage !== event.sender) desktopWorkspaceManager?.closeAll();
  desktopWorkspacePage = event.sender;
  watchDesktopWorkspacePage(event.sender);
  return ensureDesktopWorkspace(owner);
}

ipcMain.on("screen:preview-intent", localOnlySync("screen:preview-intent", (event) => {
  event.returnValue = displayMediaGuard.begin(event.senderFrame);
}));

// #4100: listening to a conversation, the computer's sound: the same one-shot
// intent, of the "listen" kind (screen-preview.cjs), right before the page's
// getDisplayMedia in the person's own click.
ipcMain.on("listening:computer-intent", localOnlySync("listening:computer-intent", (event) => {
  event.returnValue = listensToComputer(process.platform) ? displayMediaGuard.begin(event.senderFrame, "listen") : false;
}));

// Each account's page keeps its own count; the badge adds them up, as a
// chat app's icon counts every workspace (a hidden account's unread shows).
const pageUnreadCounts = new Map();
function totalUnread() {
  let total = 0;
  for (const [page, count] of pageUnreadCounts) {
    if (page.isDestroyed() || !isMainWindowPage(page)) pageUnreadCounts.delete(page);
    else total += count;
  }
  return normalizeUnreadCount(total);
}
ipcMain.on("desktop:unread-count", (event, value) => {
  const sender = BrowserWindow.fromWebContents(event.sender);
  if (!sender || sender !== mainWindow || sender.isDestroyed() || !isMainWindowPage(event.sender)) return;
  pageUnreadCounts.set(event.sender, normalizeUnreadCount(value));
  unreadCount = totalUnread();
  applyUnreadBadge(sender);
});
function showPageUnreadCount() {
  unreadCount = totalUnread();
  applyUnreadBadge(mainWindow);
}

// A nudge between the two people in a chat: bring this desktop's main
// window to the very front and shake it. The sender and the recipient each
// ask from their own app. Floating windows stay where they are. A subframe
// cannot ask, and a second call during the shake does not focus again
// (electron/window-nudge.mjs). macOS: the app takes the focus from the app
// in front (steal). Windows: the window is top most for the shake, which
// gets past the foreground lock that refuses a plain focus.
const windowNudger = createWindowNudger(undefined, () => {
  if (process.platform === "darwin") {
    app.show();
    app.focus({ steal: true });
  } else {
    app.focus();
  }
}, process.platform);
// Presence (shared/presence.ts): whether the person is at this computer.
// The main window only, its top frame only; the answer is a state and a
// number of seconds, so an organization server's page may ask too.
ipcMain.handle("desktop:system-idle", (event) => {
  const sender = BrowserWindow.fromWebContents(event.sender);
  if (!sender || sender !== mainWindow || sender.isDestroyed()) return null;
  const frame = event.senderFrame;
  const mainFrame = event.sender?.mainFrame;
  if (frame && mainFrame && frame !== mainFrame) return null;
  return systemIdleSnapshot(powerMonitor);
});

/** The main window's top frame, the only page that may ask for attention:
 * any account's page (a hidden account still notifies, as a chat app does). */
function fromMainWindowTop(event) {
  const sender = BrowserWindow.fromWebContents(event.sender);
  if (!sender || sender !== mainWindow || sender.isDestroyed() || !isMainWindowPage(event.sender)) return false;
  const frame = event.senderFrame;
  const mainFrame = event.sender?.mainFrame;
  return !(frame && mainFrame && frame !== mainFrame);
}

/** Which account's page asked for each notification still on screen, so a
 * click opens that account and tells its page (bounded, oldest first). */
const notificationAccounts = new Map();
function rememberNotificationAccount(event, request) {
  const id = typeof request?.id === "string" ? request.id : null;
  const origin = pageContexts?.originOf(event.sender) ?? null;
  if (!id || !origin) return;
  notificationAccounts.delete(id);
  notificationAccounts.set(id, origin);
  if (notificationAccounts.size > 200) notificationAccounts.delete(notificationAccounts.keys().next().value);
}

/** The account an origin belongs to: Personal or a saved server. */
function accountIdForOrigin(origin) {
  if (!origin) return null;
  if (origin === rendererOrigin()) return LOCAL_ID;
  return environmentsState.environments.find((entry) => entry.origin === origin)?.id ?? null;
}

/** Deliver a notification click or inline reply to the account that posted it. */
function deliverNotificationToPage(channel, id, ...payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const origin = notificationAccounts.get(id) ?? null;
  if (channel === "desktop:notification-click") notificationAccounts.delete(id);
  const account = accountIdForOrigin(origin);
  if (!origin || account === null) {
    mainPage()?.send(channel, id, ...payload);
    return;
  }
  void workspaceMenuAction(async () => {
    if (pageContexts?.activeOrigin() !== origin) await switchEnvironment(account);
    const page = pageContexts?.contentsFor(origin);
    if (!page || page !== mainPage()) return;
    const send = () => { if (!page.isDestroyed()) page.send(channel, id, ...payload); };
    if (page.isLoadingMainFrame()) page.once("did-stop-loading", send);
    else send();
  });
}

/** macOS asks for Notification Center authorization the first time
 * Electron posts (UNUserNotificationCenter requestAuthorization, logged by
 * Electron as "Notification authorization granted"). Electron exposes no
 * read of that status, so the state Settings shows comes from
 * desktopAttention.deliveryStatus(): whether macOS lists what was posted. */
function ensureMacNotificationAuthorized() {
  return true;
}

/** Notifications still listed in Notification Center, mirrored to disk so
 * the next launch re-attaches their click or posts again what quitting
 * removed (electron/desktop-attention.mjs). */
const DELIVERED_NOTIFICATIONS_FILE = () => path.join(app.getPath("userData"), "notifications-delivered.json");
const deliveredNotificationStore = {
  read() {
    try { return JSON.parse(fs.readFileSync(DELIVERED_NOTIFICATIONS_FILE(), "utf8")); } catch { return null; }
  },
  write(value) {
    const file = DELIVERED_NOTIFICATIONS_FILE();
    const temp = `${file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(value), { mode: 0o600 });
    fs.renameSync(temp, file);
  },
};

/** Where System Settings lets the person allow Sagax notifications. */
function notificationSettingsUrl() {
  if (process.platform === "darwin") return "x-apple.systempreferences:com.apple.Notifications-Settings.extension";
  if (process.platform === "win32") return "ms-settings:notifications";
  return null;
}

// Native notifications, the Dock bounce and the taskbar flash
// (electron/desktop-attention.mjs). A click brings the window forward and
// tells the page which conversation to open. An inline reply (macOS/Windows)
// sends the text into that chat.
const desktopAttention = createDesktopAttention({
  platform: process.platform,
  app,
  Notification,
  getWindow: () => mainWindow,
  ensureAuthorized: ensureMacNotificationAuthorized,
  store: deliveredNotificationStore,
  onClick: (id, target, origin) => {
    if (origin && !notificationAccounts.has(id)) notificationAccounts.set(id, origin);
    deliverNotificationToPage("desktop:notification-click", id, target);
  },
  onReply: (id, reply, target, origin) => {
    if (origin && !notificationAccounts.has(id)) notificationAccounts.set(id, origin);
    deliverNotificationToPage("desktop:notification-reply", id, reply, target);
  },
});

// A nudge on this computer, received or sent: bring the window to the very
// front and shake it (the shake follows this computer's switch; the window
// comes forward either way). A nudge RECEIVED also bounces the Dock icon
// until the person looks (macOS) and flashes the taskbar button (Windows,
// Linux); the sender's own window does not.
ipcMain.on("desktop:nudge", (event, options) => {
  // Only the account on screen may bring the window forward and shake it.
  if (!fromMainWindowTop(event) || event.sender !== mainPage()) return;
  const asked = options && typeof options === "object" ? options : {};
  if (asked.role !== "sent") desktopAttention.requestAttention({ bounce: "critical", flash: true });
  windowNudger.nudge(mainWindow, { shake: asked.shake !== false });
});

// A notification the page decided on (src/lib/attention.ts): shown by the
// shell so it can stay until dismissed and bring the window back on click.
ipcMain.on("desktop:notify", (event, request) => {
  if (!fromMainWindowTop(event)) return;
  rememberNotificationAccount(event, request);
  const origin = pageContexts?.originOf(event.sender) ?? "";
  desktopAttention.notify(request && typeof request === "object" ? { ...request, origin } : request);
});
// Settings > Notifications: whether notifications reach Notification Center,
// a test notification, and the System Settings pane that allows them.
ipcMain.handle("desktop:notification-status", (event) => {
  if (!fromMainWindowTop(event)) return null;
  return { ...desktopAttention.deliveryStatus(), platform: process.platform, settings: Boolean(notificationSettingsUrl()) };
});
ipcMain.handle("desktop:notification-test", async (event, text) => {
  if (!fromMainWindowTop(event)) return null;
  const asked = text && typeof text === "object" ? text : {};
  const state = await desktopAttention.test({
    title: typeof asked.title === "string" ? asked.title : "Sagax",
    body: typeof asked.body === "string" ? asked.body : "",
  });
  return { ...desktopAttention.deliveryStatus(), state, platform: process.platform, settings: Boolean(notificationSettingsUrl()) };
});
ipcMain.handle("desktop:open-notification-settings", (event) => {
  if (!fromMainWindowTop(event)) return false;
  const url = notificationSettingsUrl();
  if (!url) return false;
  return shell.openExternal(url).then(() => true, () => false);
});
// The approval a notification asked about was answered elsewhere or expired.
ipcMain.on("desktop:notify-withdraw", (event, withdrawKey) => {
  if (!fromMainWindowTop(event)) return;
  desktopAttention.withdraw(withdrawKey);
});

// ── environments: this computer's server, or a paired remote one ──────
// The app switches by loading the chosen server's own UI (electron/menu.mjs).
// Only {id, name, origin} is stored here; the session credential is the
// HttpOnly cookie /pair set for that origin, kept by Chromium's cookie jar.
const { LOCAL_ID, activeEnvironment, activeRemote, allowedOrigins, bootEnvironmentDir, bundledOrigin, parseEnvironments, parseHostedWorkspaceLink, readHostedWorkspaceLink, serializeEnvironments, serverModeEnvironment, startupEnvironmentDir, withActive, withEnvironment, withLocalEnvironment, lookupServerAtAddress, withMicrophone, withOrganizationUpgrade, withServerName, withServerMode, withoutEnvironment, withoutServerMode, workspaceMenuTemplate, workspaceNavigationAllowed, workspaceSenderAllowed, workspaceSummary, workspaceWindowTitle } = environmentsModule;
let environmentsState = { environments: [], activeId: LOCAL_ID };
let computerSharing;
const sharingPrompts = new Set();

// Opt-in computer sharing is gated by the server this desktop runs, the same
// way every other server setting reaches this process: the booleans-only
// /api/config status (server/index.ts configStatus → features). It is read
// before the connector could start and again whenever a workspace control is
// used, so a maintainer who edits config.json and restarts the server does not
// have to reinstall the app. Unreachable or older server → off.
let sharedComputersAllowed = false;

async function refreshSharedComputersAllowed() {
  // Organization computers use the signed-in desktop bridge.
  if (serverModeEnvironment(environmentsState)) return false;
  // The window may open while the server still loads (startServerOn): the
  // three seconds below are the server's to answer in, not its start.
  await localServerAnswering;
  sharedComputersAllowed = await fetch(`http://127.0.0.1:${SERVER_PORT}/api/config`, { signal: AbortSignal.timeout(3_000) })
    .then((res) => (res.ok ? res.json() : null))
    .then((status) => status == null ? null : status.features?.sharedComputers === true)
    .catch(() => null);
  return sharedComputersAllowed;
}

// The lent screen's lock on this computer, with the real reason when it
// is refused (electron/host-screen-lease.mjs).
const hostScreenLease = createHostScreenLease({
  fetch: (url, init) => fetch(url, init),
  url: () => `http://127.0.0.1:${SERVER_PORT}/api/desktop/shared-computer-control`,
  headers: () => desktopServerHeaders({ "content-type": "application/json" }, { packaged: app.isPackaged, token: desktopMutationToken }),
});

function sharingController() {
  computerSharing ??= createComputerSharing({
    file: path.join(app.getPath("userData"), "computer-sharing.json"),
    // The harness server's data directory holds provider API keys and
    // sessions.json, so a broad share must never reach it either.
    protectedPaths: [desktopDataDir()],
    // main's own calls never go through the bundled-UI handler (bundled-ui.cjs)
    fetch: (url, init) => session.defaultSession.fetch(url, { ...init, bypassCustomProtocolHandlers: true }),
    environments: () => environmentsState.environments.filter((env) => !env.org),
    enabled: refreshSharedComputersAllowed,
    agentSessions: (args, origin) => agentSessions.operate(args, origin),
    cuaConnection: () => cuaReady,
    hostControl: (id, signal) => hostScreenLease(id, signal),
  });
  return computerSharing;
}

// ── desktop bridge (server mode + paired non-org workspaces, #4856) ─────
// The server's bots, working for the person signed in here, run their tools
// on this computer and their traffic leaves through it
// (electron/desktop-bridge.mjs, server/desktop/desktop-bridge.ts). While this
// app is on that remote server and signed in; the cookie and the bridge
// secret never leave the main process.
let desktopBridgeConnector = null;
let bridgeBrowseSession = null;
async function bridgeBrowse(url, screenshot, signal) {
  // Its own in-memory session: no cookie of the person's own browsing, and
  // never this app's own session with the server.
  bridgeBrowseSession ??= session.fromPartition("sagax-bridge-browse");
  const win = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { session: bridgeBrowseSession, offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true } });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const stop = () => { if (!win.isDestroyed()) win.destroy(); };
  signal?.addEventListener("abort", stop, { once: true });
  try {
    await Promise.race([win.loadURL(url), new Promise((_, reject) => setTimeout(() => reject(new Error("The page took too long to load")), 30_000))]);
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (screenshot) {
      const image = await win.webContents.capturePage();
      return { content: [{ type: "image", data: image.toPNG().toString("base64"), mimeType: "image/png" }, { type: "text", text: `screenshot of ${url}` }] };
    }
    const html = String(await win.webContents.executeJavaScript("document.documentElement.outerHTML"));
    return { content: [{ type: "text", text: html.length > 512 * 1024 ? `${html.slice(0, 512 * 1024)}\n[page shortened]` : html }] };
  } finally {
    signal?.removeEventListener("abort", stop);
    stop();
  }
}
/** The person's yes, on this computer, before a bot creates the Local VM
 * here through the desktop bridge (as solo mode asks in its settings). */
async function confirmBridgeLocalVm({ runtime, needsImage, signal }) {
  const env = serverModeEnvironment(environmentsState);
  const french = /^fr\b/i.test(app.getLocale());
  const server = env?.name ?? (french ? "votre serveur" : "your server");
  const detail = french
    ? [
      `Un robot de ${server}, qui travaille pour vous, veut un bureau Linux (Local VM) sur cet ordinateur, avec ${runtime}.`,
      needsImage ? "Sagax télécharge et construit d'abord l'image du bureau (quelques Go, plusieurs minutes)." : "L'image du bureau est déjà prête.",
      "Le Local VM utilise jusqu'à 4 Go de mémoire et 2 processeurs, n'est joignable que depuis cet ordinateur et garde ses fichiers dans le dossier de Sagax. Vous pourrez le supprimer plus tard.",
    ]
    : [
      `A bot on ${server}, working for you, wants a Linux desktop (Local VM) on this computer, with ${runtime}.`,
      needsImage ? "Sagax first downloads and builds the desktop image (a few GB, several minutes)." : "The desktop image is already prepared.",
      "The Local VM uses up to 4 GB of memory and 2 processors, is reachable from this computer only and keeps its files in Sagax's folder. You can remove it later.",
    ];
  const { response } = await dialog.showMessageBox(mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined, {
    type: "question",
    message: french ? "Créer un Local VM sur cet ordinateur?" : "Create a Local VM on this computer?",
    detail: detail.join("\n\n"),
    buttons: french ? ["Créer", "Annuler"] : ["Create", "Cancel"],
    defaultId: 1, cancelId: 1,
    ...(signal ? { signal } : {}),
  });
  return response === 0 && !signal?.aborted;
}

/** The person's SOCKS5 user name and password for the system proxy, asked
 * once in a small window of the app when the proxy asks and none is known
 * (proxy-credentials.mjs). Resolves { username, password } or null. */
async function askProxyPassword({ host, port }) {
  const french = /^fr\b/i.test(app.getLocale());
  const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
  const win = new BrowserWindow({
    parent, modal: Boolean(parent), width: 440, height: 330, resizable: false, minimizable: false, maximizable: false, show: false,
    title: french ? "Mot de passe du proxy" : "Proxy password",
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true, partition: "sagax-proxy-password" },
  });
  win.setMenuBarVisibility?.(false);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  const closed = new Promise((resolve) => win.once("closed", () => resolve(null)));
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(proxyPasswordPage({ host, port, french }))}`);
    win.show();
    return await Promise.race([win.webContents.executeJavaScript(proxyPasswordAnswerScript, true), closed]);
  } catch {
    return null;
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

let bridgeProxyCredentials = null;
function desktopBridgeProxyCredentials() {
  bridgeProxyCredentials ??= createProxyCredentials({
    store: createProxyCredentialStore({
      file: path.join(app.getPath("userData"), "proxy-passwords.bin"), fs, log: (message) => slog(message),
      encryption: {
        available: async () => (await safeStorage.isAsyncEncryptionAvailable()) &&
          (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text"),
        encrypt: (value) => safeStorage.encryptStringAsync(value),
        decrypt: (buffer) => safeStorage.decryptStringAsync(buffer),
      },
    }),
    prompt: askProxyPassword,
  });
  return bridgeProxyCredentials;
}

let bridgeLocalModelKeys = null;
/** The per-loopback-server API keys the person set on this computer, kept
 * encrypted by the OS and never sent to the organization server. */
function desktopBridgeLocalModelKeys() {
  bridgeLocalModelKeys ??= createLocalModelKeyStore({
    file: path.join(app.getPath("userData"), "local-model-keys.bin"), fs, log: (message) => slog(message),
    encryption: {
      available: async () => (await safeStorage.isAsyncEncryptionAvailable()) &&
        (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text"),
      encrypt: (value) => safeStorage.encryptStringAsync(value),
      decrypt: (buffer) => safeStorage.decryptStringAsync(buffer),
    },
  });
  return bridgeLocalModelKeys;
}

function desktopBridge() {
  // The bridge's attachments folder: files the server stages for this Mac,
  // and attachments an Apple app read saves for the server to read back.
  const attachmentsDir = path.join(app.getPath("temp"), "Sagax", "attachments");
  desktopBridgeConnector ??= createDesktopBridge({
    environment: () => environmentsModule.bridgeEnvironment(environmentsState),
    agentSessions: (args, origin) => agentSessions.operate(args, origin),
    power: powerMonitor,
    // main's own calls never go through the bundled-UI handler (bundled-ui.cjs)
    fetch: (url, init) => session.defaultSession.fetch(url, { ...init, bypassCustomProtocolHandlers: true }),
    cookieHeader: async (origin) => (await session.defaultSession.cookies.get({ url: origin })).map((cookie) => `${cookie.name}=${cookie.value}`).join("; "),
    attachmentsDir,
    // The app's own data (its cookies and grants) and the harness data dir
    // never pass through the bridge; the person's credential stores neither.
    protectedPaths: [app.getPath("userData"), desktopDataDir()],
    activityFile: path.join(app.getPath("userData"), "desktop-bridge-activity.jsonl"),
    // The person's own network: Chromium's stack, the OS proxy and the VPN.
    fetchUrl: (url, init) => session.fromPartition("sagax-bridge-net").fetch(url, init),
    // The system proxy for each destination (a PAC file included), and the
    // SOCKS5 password when the proxy asks: this app's environment, else what
    // the person typed once here (kept encrypted by the OS).
    resolveProxy: (url) => session.defaultSession.resolveProxy(url),
    proxyCredentials: desktopBridgeProxyCredentials(), appPorts: () => [SERVER_PORT],
    // The per-loopback-server API key for a key-protected local server
    // by base URL. Desktop-side only; used to authenticate the
    // probe and the model-serving calls to 127.0.0.1.
    localModelKeyFor: (base) => desktopBridgeLocalModelKeys().get(base),
    // The Apple apps of this Mac (Plugins > This Mac): only the apps the
    // person switched on here; the bot's approval mode already ran server-side.
    macApp: async (toolName, args, signal) => {
      const appId = macAppOfTool(toolName);
      if (!appId || !macAppEnabled(app.getPath("userData"), appId)) {
        return { content: [{ type: "text", text: `${appId ?? "This app"} is off on this Mac. The person turns it on in Connect Apps > This Mac.` }], isError: true };
      }
      return runMacAppCall(toolName, args, { signal, saveDir: attachmentsDir, filesDir: attachmentsDir });
    },
    macAppsOn: () => MAC_APP_IDS.filter((id) => macAppEnabled(app.getPath("userData"), id)),
    browse: bridgeBrowse,
    cuaConnection: async () => {
      const connection = await cuaReady.catch(() => null);
      return connection?.mcpCommand ? connection : null;
    },
    // The Local VM on this computer, bound to this app's own data dir; an
    // install happens only after the person confirms here, in an OS dialog.
    localVm: createLocalVm({
      dataDir: desktopDataDir(),
      home: app.getPath("home"),
      openExternal: (url) => shell.openExternal(url),
      // A bot asking for a Local VM here: the person says yes on this computer.
      confirmCreate: confirmBridgeLocalVm,
      confirm: async ({ product, method }) => {
        const window = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
        const message = method === "brew" ? `Install ${product} with Homebrew?` : `Open the ${product} download page?`;
        const detail = method === "brew"
          ? `Sagax runs "brew install --cask ${product.toLowerCase()}" on this computer. ${product} runs the Local VM, an isolated Linux desktop for your bots. macOS may ask for your password.`
          : `${product} runs the Local VM, an isolated Linux desktop for your bots. Install it, open it once, then come back and choose Set up in one click.`;
        const options = { type: "question", buttons: ["Continue", "Cancel"], defaultId: 0, cancelId: 1, message, detail };
        const answer = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options);
        return answer.response === 0;
      },
    }),
  });
  return desktopBridgeConnector;
}

async function offerComputerSharing(win, contents = win.webContents) {
  const env = activeEnvironment(environmentsState);
  // Asked on the page on screen only, never by a hidden account's page.
  if (!env || env.org || sharingPrompts.has(env.id) || win.isDestroyed() || contents !== mainPage()) return;
  sharingPrompts.add(env.id);
  try {
    // #4856: paired workspaces use the desktop bridge; prompt once per identity.
    const authSession = await session.defaultSession.fetch(`${env.origin}/api/auth/session`, {
      credentials: "include", bypassCustomProtocolHandlers: true, signal: AbortSignal.timeout(5_000),
    }).then((res) => (res.ok ? res.json() : null)).catch(() => null);
    if (!authSession || authSession.kind !== "session" || win.isDestroyed() || contents.isDestroyed() || contents !== mainPage() || activeEnvironment(environmentsState)?.id !== env.id) return;
    const current = sharingController().state(env.id);
    if (current.enabled || current.access === "always" || current.access === "ask") return;
    const choice = await dialog.showMessageBox(win, {
      type: "question", message: `Allow computer access for ${env.name}?`,
      detail: "Let this server's bots use this computer through the desktop bridge while the app is signed in, only when you are the person asking. Choose Always allow, Ask every time, or Never allow. Linked folders stay a separate read setting. You can change this later in Settings → Servers.",
      buttons: ["Choose access", "Not now"], defaultId: 1, cancelId: 1,
    });
    if (choice.response === 0) openWorkspaceSettings(env.id);
  } catch { /* Not paired yet, or offline: no grant, no prompt. */ }
  finally { sharingPrompts.delete(env.id); }
}

function environmentsFile() {
  return path.join(app.getPath("userData"), "environments.json");
}

function readEnvironments() {
  try {
    const state = parseEnvironments(fs.readFileSync(environmentsFile(), "utf8"));
    // Stamp local entries with whether their dir is absent right now: the
    // renderer offers "forget and delete" and the menu marks the row from
    // this, and it is only true at read time.
    return {
      ...state,
      environments: state.environments.map((entry) =>
        entry.kind === "local" ? { ...entry, missing: !fs.existsSync(entry.dataDir) } : { ...entry, missing: false }),
    };
  } catch {
    return { environments: [], activeId: LOCAL_ID };
  }
}

function writeEnvironments(state) {
  const file = environmentsFile();
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temporary, serializeEnvironments(state), { mode: 0o600 });
    fs.renameSync(temporary, file);
  } catch (error) {
    try {
      fs.rmSync(temporary, { force: true });
    } catch {}
    slog(`environments save failed: ${error?.message ?? error}`);
    throw new Error("Could not save server connections on this computer. Please try again.");
  }
}

// A saved server at a plain http address on this person's own network is an
// insecure origin to Chromium, which hides the microphone from its page: a Live
// call there never starts (electron/plain-http-servers.mjs). The vouch is a
// Chromium launch switch, so it is taken from the saved registry here, while
// this file still runs, and never from the ready handler further down: a
// server saved later counts from the next launch. https and loopback need no
// vouch.
vouchForPlainHttpServers(app.commandLine, readEnvironments().environments);

/** Where the main window should be: the active remote server, else Local. */
function activeOrigin() {
  return activeEnvironment(environmentsState)?.origin ?? rendererOrigin();
}

// The artifact windows the Window menu names (set once they exist, below).
let artifactWindowsMenu = { entries: () => [], show: () => false };

function refreshApplicationMenu() {
  Menu.setApplicationMenu(
    buildApplicationMenu({
      quickBarItem: usageTray.isShown() ? undefined : quickBar.entry(),
      artifactWindows: artifactWindowsMenu.entries(),
      onShowArtifactWindow: (artifactId) => artifactWindowsMenu.show(artifactId),
      environments: environmentsState.environments,
      activeId: environmentsState.activeId,
      onSwitch: (id) => void workspaceMenuAction(() => switchEnvironment(id)),
      onAddFromClipboard: () => void addServerFromClipboard(),
      onConnect: () => void workspaceMenuAction(openWorkspaceSettings),
      onForget: (id) => void workspaceMenuAction(() => forgetEnvironment(id)),
      onOpenSettings: () => {
        mainPage()?.send("app:open-settings");
      },
      ...settingsFileMenuActions({ here: () => !desktopRemoteAccess && !activeEnvironment(environmentsState), file: () => path.join(runningDataDir ?? desktopDataDir(), "config.json"),
        port: SERVER_PORT, token: () => desktopMutationToken, header: DESKTOP_MUTATION_HEADER, shell, fs, dialog, language: () => readDesktopLanguage(app.getPath("userData")) || "",
      }),
      onOpenAbout: () => {
        mainPage()?.send("app:open-about");
      },
      serverModeId: serverModeEnvironment(environmentsState)?.id ?? null,
      onLeaveServerMode: () => void workspaceMenuAction(leaveServerMode),
    }),
  );
}

// ── this app's own UI on an organization server (electron/bundled-ui.cjs) ──
// While an organization server is on screen, every page request to its
// origin is answered from this app's bundle and its API is passed through
// untouched: the same UI as on this computer, the server's session and
// authorization. The handler takes a whole scheme (protocol.handle), so it is
// installed only while such a server is on screen: Personal and every other
// page then reach the network natively (measured: the passthrough cost main
// CPU and latency, and stopped an embedded YouTube video). A hidden
// organization page keeps its loaded app; it is opened, never prepared
// hidden, so it always loads through the bundle.
const bundledSchemes = new Set();
let currentBundledOrigin = null;
let bundledOriginsNow = [];
function bundledUiStaticDir() {
  if (app.isPackaged) return path.join(process.resourcesPath, "ui");
  return process.env.SAGAX_BUNDLED_UI_DIR || null;
}
function bundledUiDevOrigin() {
  if (app.isPackaged || process.env.SAGAX_BUNDLED_UI_DIR) return null;
  return new URL(DEV_URL).origin;
}
// The page frames a window is loading as an iframe (noted by
// installPageFrameWatch below): passed through net.fetch, they would
// otherwise say "empty" and the server refuses a page frame that is not an
// iframe (blank card, 0.8.12).
const bundledPageFrames = bundledUiModule.createPageFrameLoads();
// Every window of this app, present and future (the main window and each
// account's page, an artifact's or a page's own window, the Data window, the
// floating bots, Hibou 98): a published page's frame is guarded and noted
// from here, once, for each WebContents the app creates. No window module
// hooks will-frame-navigate for a page frame itself (electron/page-frames.mjs).
installPageFrameWatch(app, {
  block: blockPageFrameNavigation,
  expect: (url) => bundledPageFrames.expect(url),
  log: (line) => slog(line),
});
const bundledUiHandler = bundledUiModule.createBundledUiHandler({
  origin: () => bundledOriginsNow,
  staticDir: bundledUiStaticDir,
  devOrigin: bundledUiDevOrigin,
  fetch: (input, init) => net.fetch(input, init),
  readFile: (file) => fs.promises.readFile(file),
  pageFrames: bundledPageFrames,
  log: (line) => slog(line),
});
function syncBundledUi() {
  const onScreen = bundledOrigin(environmentsState);
  const origins = onScreen ? [onScreen] : [];
  const schemes = new Set(origins.map((origin) => new URL(origin).protocol.slice(0, -1)));
  for (const scheme of bundledSchemes) {
    if (schemes.has(scheme)) continue;
    try { session.defaultSession.protocol.unhandle(scheme); } catch {}
    bundledSchemes.delete(scheme);
  }
  for (const scheme of schemes) {
    if (bundledSchemes.has(scheme)) continue;
    try {
      session.defaultSession.protocol.handle(scheme, bundledUiHandler);
      bundledSchemes.add(scheme);
    } catch (error) {
      slog(`bundled UI: could not take over ${scheme} (${error?.message ?? error})`);
    }
  }
  bundledOriginsNow = origins.filter((origin) => bundledSchemes.has(new URL(origin).protocol.slice(0, -1)));
  const active = bundledOrigin(environmentsState);
  currentBundledOrigin = active && bundledOriginsNow.includes(active) ? active : null;
  setBundledOrigin(currentBundledOrigin);
}

// The floating bots and the Hibou 98 assistant draw from the local server's
// page. In server mode the packaged app runs no local server, so they draw
// from this app's bundle instead, in an in-memory session of their own that
// holds no cookie and answers nothing but UI files.
let detachedUiSession = null;
function detachedUiSessionIfNeeded() {
  if (serverReady || !app.isPackaged) return null;
  if (!detachedUiSession) {
    detachedUiSession = session.fromPartition("sagax-detached-ui");
    detachedUiSession.protocol.handle("https", bundledUiModule.createDetachedUiHandler({
      staticDir: bundledUiStaticDir,
      devOrigin: () => null,
      fetch: (input, init) => net.fetch(input, init),
      readFile: (file) => fs.promises.readFile(file),
      log: (line) => slog(line),
    }));
  }
  return detachedUiSession;
}
function detachedPageOrigin() {
  return detachedUiSessionIfNeeded() ? bundledUiModule.DETACHED_UI_ORIGIN : rendererOrigin();
}

function persistEnvironments(next) {
  writeEnvironments(next);
  environmentsState = next;
  syncBundledUi();
  desktopBridge().sync();
  refreshApplicationMenu();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setTitle(workspaceWindowTitle(environmentsState, desktopRemoteAccess));
  // A server saved, marked, forgotten or left: the owner identity follows.
  void ownerIdentitySync.refresh("servers changed");
}

async function workspaceMenuAction(action) {
  try { await action(); } catch (error) {
    await dialog.showMessageBox({ type: "error", message: "Could not update servers", detail: error.message });
  }
}

/**
 * Show `url`'s account in the main window. Each account keeps its own page
 * (electron/page-contexts.mjs): one already open is shown as it was left, at
 * once, still signed in, with its conversations, drafts and screen; only a
 * specific address, or `reload`, loads it again. did-fail-load shows the
 * connection error and returns to the local app.
 */
function navigateMainWindow(url, { reload = false, account = null } = {}) {
  if (!mainWindow || mainWindow.isDestroyed() || !pageContexts) return;
  // `account`: the account whose page shows `url` (a loading or error page
  // of this app, which has no origin of its own).
  let origin = account;
  try {
    origin ??= new URL(url).origin;
  } catch {
    return;
  }
  const started = performance.now();
  const before = mainPage();
  // Floating bots, the detached assistant and the two-desktop panes belong
  // to the page that drives them: another account's page brings its own.
  let previousOrigin = null;
  try { previousOrigin = pageContexts.activeOrigin() ?? new URL(before?.getURL() ?? "").origin; } catch {}
  const otherAccount = previousOrigin !== origin;
  if (otherAccount) {
    floatingBotWindows.closeAll();
    retroAssistantWindow.close();
    desktopWorkspaceManager?.closeAll();
  }
  const shown = pageContexts.show(origin, url);
  if (!shown) return;
  // the icon's figures are the account on screen's
  if (otherAccount) usageTray.refresh();
  // A page kept open but showing this app's loading or error page (not its
  // account's address) loads the account now.
  let onItsAddress = false;
  try { onItsAddress = new URL(shown.contents.getURL()).origin === origin; } catch {}
  if (shown.reused && (reload || !onItsAddress || !isAccountHome(url, origin))) void shown.contents.loadURL(url).catch(() => {});
  if (otherAccount) {
    mainWindow.setTitle(workspaceWindowTitle(environmentsState, desktopRemoteAccess));
    dataWindows.mainNavigated(shown.contents.getURL() || url);
    artifactWindows.mainNavigated(shown.contents.getURL() || url);
    // The page shown as it was: its floated bots open again, its badge counts.
    if (shown.reused) {
      try { shown.contents.send("floating-bots:shown"); } catch {}
    }
    showPageUnreadCount(shown.contents);
    showPageSkin(shown.contents);
    showPageRoster(shown.contents);
    // A page opened hidden was not on screen when it loaded: offer sharing now.
    if (shown.reused) void offerComputerSharing(mainWindow, shown.contents);
  }
  slog(`account: ${origin === rendererOrigin() ? "Personal" : origin} on screen in ${Math.round(performance.now() - started)} ms (${shown.reused ? "its page as it was" : "page opened"})`);
}

/** Server mode refuses another server (Personal is a switch, see switchEnvironment). */
function requireNotServerMode() {
  const locked = serverModeEnvironment(environmentsState);
  if (locked) throw new Error(`This app is connected to ${locked.name}. Change the server in Settings > General first.`);
}

/** The data-directory lease for a switch or rollback target: the default dir
 * carries the same legacy `.opengrokbot` guard the boot path uses, any other
 * dir leases plainly. */
function acquireDataDirLeaseFor(dir) {
  return dir === desktopDataDir()
    ? acquireDataDirLease(dir, { legacyDataDir: path.join(app.getPath("home"), ".opengrokbot") })
    : acquireDataDirLease(dir);
}

/** Move the server child onto `targetDir`'s environment. The supervisor is
 * paused first: stopping the child here is deliberate, and its recovery
 * would fork on the wrong data dir. resume() is in a finally — on every
 * path, including a releaseLease/persistActive throw escaping the
 * orchestrator, the supervisor must not stay paused. */
async function switchLocalEnvironmentTo(targetDir, targetId) {
  if (!app.isPackaged) return { ok: false, error: "dev" };
  // Server mode runs no local server (docs/code/apps.md "Launch flow"): moving the
  // child onto a data dir would start one. Only leaving server mode does.
  if (serverModeEnvironment(environmentsState)) return { ok: false, error: "server_mode" };
  // One switch owns the child and the lease until it settles; its probe can
  // run a full boot timeout, and a second switch sharing that window would
  // be un-paused by the first's finally mid-handoff.
  if (localSwitchInFlight) return { ok: false, error: "busy" };
  const previousDir = runningDataDir ?? startupEnvironmentDir(environmentsState, desktopDataDir());
  let targetStopTimedOut = false;
  const stopChild = async () => {
    const proc = serverSupervisor.ownedChild();
    if (!proc) return;
    if (!(await stopUtilityServer(proc, { graceful: proc === serverProc }))) {
      throw new Error("the server child did not stop");
    }
  };
  let switchSucceeded = false;
  const failedSwitch = () => {
    // Orchestrator error strings are an open set ("locked", "unavailable",
    // raw probe outcomes): one generic dialog, the specific string in the log.
    dialog.showErrorBox(
      "Could not switch environments",
      "Sagax could not switch to that environment. The app log has the details.",
    );
    return { ok: false, error: "switch-failed" };
  };
  localSwitchInFlight = true;
  serverSupervisor.pause();
  try {
    const result = await switchLocalEnvironment({
      targetDir,
      targetId,
      port: SERVER_PORT,
      deps: {
        stopChild,
        releaseLease: async () => {
          desktopDataDirLease?.release();
          desktopDataDirLease = null;
        },
        acquireLease: async (dir) => {
          desktopDataDirLease = acquireDataDirLeaseFor(dir);
          runningDataDir = dir;
        },
        createDir: async (dir) => {
          await fs.promises.mkdir(dir, { recursive: true });
        },
        // startServerOn health-probes its own child by PID and answers with
        // a proc only once that child is ready, so no second poll is needed.
        startChild: async (port) => {
          const started = await startServerOn(port, targetDir);
          targetStopTimedOut = started.reason === "stuck-child";
          return started.proc && serverSupervisor.ready(started.proc) ? started.proc : null;
        },
        probeReady: async () => serverProc ? "ready" : "exited",
        rollback: async () => {
          // startServerOn can return null with a live target. Its exit,
          // never a probe result, permits handing the target lease back.
          const target = serverSupervisor.ownedChild();
          if (target) {
            serverSupervisor.claimForStop(target);
            if (targetStopTimedOut) throw new Error("the target child is still stopping");
            await stopChild();
          }
          try {
            desktopDataDirLease?.release();
          } catch (error) {
            slog(`switch rollback lease release failed: ${error?.message ?? error}`);
          }
          desktopDataDirLease = null;
          desktopDataDirLease = acquireDataDirLeaseFor(previousDir);
          runningDataDir = previousDir;
          const restored = await startServerOn(SERVER_PORT, previousDir);
          // Adoption is the caller's job (startServerOn only watches):
          // without the ready mark the rolled-back child is no one's —
          // serverProc stays null, so the next switch's stopChild would
          // skip it and collide on the port, and no recovery is armed.
          if (restored.proc) serverSupervisor.ready(restored.proc);
          else {
            const error = new Error(`could not restart the server on ${previousDir}`);
            slog(`switch rollback ${error.message}`);
            throw error;
          }
        },
        persistActive: (id) => persistEnvironments(withActive(environmentsState, id)),
        log: slog,
      },
    });
    if (!result.ok) {
      slog(`environment switch to ${targetDir} failed (${result.error})`);
      return failedSwitch();
    }
    switchSucceeded = true;
    // Same address, another data folder: Personal's page loads anew.
    navigateMainWindow(rendererOrigin(), { reload: true });
    return { ok: true };
  } catch (error) {
    slog(`environment switch to ${targetDir} failed (${error?.message ?? error})`);
    return failedSwitch();
  } finally {
    serverSupervisor.resume();
    // The rollback above owns the restart on most failure paths, but an
    // orchestrator rejection before rollback runs (a throwing releaseLease)
    // or a failed rollback leaves this environment with no server at all,
    // sometimes with no lease either (the rollback released the target's
    // and could not take the previous folder's back). Take that lease back
    // when none is held, then fork once more on the previous folder (the
    // registry never moved off it). Never on success.
    const revive = async () => {
      if (desktopShutdownStarted || serverSupervisor.ownedChild()) return;
      if (desktopDataDirLease && runningDataDir && runningDataDir !== previousDir) {
        desktopDataDirLease.release();
        desktopDataDirLease = null;
      }
      slog(`environment switch to ${targetDir} left no server child; restarting the active environment`);
      await reviveAfterFailedSwitch({
        previousDir,
        hasLease: () => Boolean(desktopDataDirLease),
        log: slog,
        acquireLease: async (dir) => {
          desktopDataDirLease = acquireDataDirLeaseFor(dir);
          runningDataDir = dir;
        },
        startChild: async (dir) => {
          const revived = await startServerOn(SERVER_PORT, dir);
          if (revived.proc) serverSupervisor.ready(revived.proc);
          return revived.proc;
        },
      });
    };
    if (!switchSucceeded) {
      const owned = serverSupervisor.ownedChild();
      if (!owned) await revive().catch((error) => slog(`switch revive failed: ${error.message}`));
      else if ((runningDataDir && runningDataDir !== previousDir) || owned !== serverProc) {
        // A stuck child can exit after stop timed out. Keep its lease until
        // then, and let a newer switch take precedence over this rollback.
        const lease = desktopDataDirLease;
        void utilityServerExits.get(owned).then(async () => {
          if (localSwitchInFlight || lease !== desktopDataDirLease) return;
          localSwitchInFlight = true;
          try { await revive(); } finally { localSwitchInFlight = false; }
        }).catch((error) => slog(`deferred rollback failed: ${error.message}`));
      }
    }
    // Held through the revive, so a second switch cannot start while the
    // previous folder is being taken back.
    localSwitchInFlight = false;
  }
}

/**
 * Switch accounts: Personal (this computer's own space), a saved server, or
 * a named local environment. Never a sign-out and never a new sign-in: each
 * account keeps its session (its own cookie, on its own origin) and its page
 * (navigateMainWindow), so the switch only changes which page is on screen.
 */
async function switchEnvironment(id) {
  if (id === environmentsState.activeId || (id !== LOCAL_ID && !environmentsState.environments.some((entry) => entry.id === id))) return;
  // Server mode: the organization's server and Personal; no named local
  // environment and no other saved server.
  const locked = serverModeEnvironment(environmentsState);
  if (locked && id !== LOCAL_ID && id !== locked.id) return;
  if (locked && id === LOCAL_ID) return await openPersonalInServerMode();
  const entry = environmentsState.environments.find((candidate) => candidate.id === id);
  if (entry?.kind === "local") return await switchLocalEnvironmentTo(entry.dataDir, entry.id);
  // Leaving any named folder for "This computer" is the same flow onto the
  // default dir, even when the window shows a remote server but the child is
  // still on a named folder ("This computer" has no entry of its own).
  if (id === LOCAL_ID && (runningDataDir ?? desktopDataDir()) !== desktopDataDir()) {
    return await switchLocalEnvironmentTo(desktopDataDir(), LOCAL_ID);
  }
  persistEnvironments(withActive(environmentsState, id));
  navigateMainWindow(activeOrigin());
}

/** Server mode runs no local server until the person opens Personal: the
 * first time, it starts here (the server's page stays signed in and open
 * meanwhile), and from then on with the app (environments.cjs `personal`). */
let localServerStart = null;
async function openPersonalInServerMode() {
  if (!app.isPackaged || serverReady || desktopRemoteAccess) {
    persistEnvironments(withActive(environmentsState, LOCAL_ID));
    navigateMainWindow(rendererOrigin());
    return;
  }
  const waiting = rendererOrigin();
  persistEnvironments(withActive(environmentsState, LOCAL_ID));
  navigateMainWindow(loadingPage({ language: recoveryLanguage(), iconDataUrl: recoveryIconDataUrl() }), { account: waiting });
  localServerStart ??= (async () => {
    slog("server mode: Personal opened, starting this computer's server");
    const started = await startServerPackaged();
    if (started.pending) return (await started.adoption) === "adopted";
    return started === true;
  })().finally(() => { localServerStart = null; });
  const started = await localServerStart;
  if (!pageContexts) return;
  const origin = rendererOrigin();
  // The port may differ from the one the page waited on: that page goes.
  if (origin !== waiting) pageContexts.drop(waiting);
  if (environmentsState.activeId !== LOCAL_ID) return;
  if (!started) {
    navigateMainWindow(buildErrorPage({ allPortsOccupied: serverStartConflictOnly }), { account: origin, reload: true });
    return;
  }
  navigateMainWindow(origin, { reload: true });
}

/** Signing in from the launch screen: the organization server becomes the
 * one this app opens on (environments.cjs withServerMode). */
let leavingServerMode = false;
/** Leave server mode, the one way out (Settings > General > Server >
 * Sign out, or Server > Change server…): after a native confirmation, sign out
 * of the server, forget it and its page data, and come back to this
 * computer's launch screen. Local bots, conversations and keys were never
 * touched and are as they were. A packaged app that ran no local server in
 * server mode restarts to start it. */
async function leaveServerMode() {
  const locked = serverModeEnvironment(environmentsState);
  if (!locked || leavingServerMode) return { left: false };
  leavingServerMode = true;
  try {
    const { response } = await dialog.showMessageBox(mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined, {
      type: "question",
      buttons: ["Sign out", "Cancel"],
      defaultId: 1,
      cancelId: 1,
      message: `Sign out of ${locked.name}?`,
      detail: `This app signs out of ${new URL(locked.origin).host} and returns to the launch screen, where you choose No server or another server. Your bots stay on the server; nothing on this computer is changed.`,
    });
    if (response !== 0) return { left: false };
    try {
      const signedOut = await session.defaultSession.fetch(`${locked.origin}/api/auth/logout`, { method: "POST", credentials: "include", headers: { origin: locked.origin }, signal: AbortSignal.timeout(5_000), bypassCustomProtocolHandlers: true });
      if (!signedOut.ok) throw new Error(`HTTP ${signedOut.status}`);
    } catch (error) {
      slog(`leave server mode: logout not confirmed (${error?.message ?? error})`);
    }
    try {
      await session.defaultSession.clearStorageData({ origin: locked.origin, storages: ["localstorage", "indexdb", "serviceworkers", "cachestorage"] });
    } catch (error) {
      slog(`leave server mode: storage clear failed: ${error?.message ?? error}`);
    }
    try { sharingController().forget(locked); } catch {}
    // The person's memory copy from that server leaves with them.
    void orgMemoryCache().forgetSource(locked.origin).catch(() => {});
    floatingBotWindows.closeAll();
    retroAssistantWindow.close();
    persistEnvironments(withoutServerMode(environmentsState));
    // Signing out of this server closes its page only: Personal's stays.
    pageContexts?.drop(locked.origin);
    if (app.isPackaged && !serverReady && !desktopRemoteAccess) {
      relaunchAfterDesktopRemoteChange();
    } else {
      // Personal's page again, loaded anew: the launch screen comes back there.
      navigateMainWindow(`${rendererOrigin()}/`, { reload: true });
    }
    return { left: true };
  } finally {
    leavingServerMode = false;
  }
}

/** Register a named local environment. An omitted dataDir lands beside the
 * home directory as `.sagax-<slug>`; a supplied one must be exactly
 * its normalized absolute form with no "." or ".." segments — the registry
 * and every later lease/child on it take this exact string. */
function createLocalEnvironment(name, dataDir) {
  if (!app.isPackaged) return { ok: false, error: "dev", state: environmentsState };
  // Server mode locks the app to its organization server (docs/code/apps.md "Launch
  // flow"): no local environment is created while it is set.
  if (serverModeEnvironment(environmentsState)) return { ok: false, error: "server_mode", state: environmentsState };
  const state = environmentsState;
  let candidateDir;
  if (dataDir === undefined || dataDir === null || dataDir === "") {
    const slug = typeof name === "string"
      ? name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
      : "";
    // A missing or blank name is rejected; a name with no ASCII letters (a
    // Hindi or Japanese name, say) gets a generated suffix instead — the slug
    // is a directory hint, not a requirement.
    if (typeof name !== "string" || !name.trim()) return { ok: false, error: "name", state };
    candidateDir = path.join(os.homedir(), `.sagax-${slug || randomUUID().slice(0, 8)}`);
  } else {
    candidateDir = typeof dataDir === "string" ? dataDir.trim() : "";
    if (
      !candidateDir
      || candidateDir.split("/").some((segment) => segment === "." || segment === "..")
      || candidateDir !== path.normalize(candidateDir)
    ) {
      return { ok: false, error: "path", state };
    }
  }
  const result = withLocalEnvironment(state, { name, dataDir: candidateDir }, randomUUID, desktopDataDir());
  if (!result.ok) return { ok: false, error: result.error, state };
  persistEnvironments(result.state);
  return { ok: true, state: environmentsState };
}

const organizationEntry = createOrganizationEntry({
  readState: () => ({ environments: environmentsState, remoteAccess: desktopRemoteAccess,
    restartIntent: organizationRestartIntent(secureCredentialState?.read() ?? secureCredentials) }),
  confirm: async ({ kind, name, origin }) => {
    const { response } = await dialog.showMessageBox({
      type: "question",
      buttons: [kind === "companion" ? "Disconnect and restart locally" : "Use this computer", "Cancel"],
      defaultId: 1, cancelId: 1,
      message: kind === "companion" ? `Disconnect from ${name} to sign in locally?` : `Leave ${name} and sign in on this computer?`,
      detail: `${origin}\n\nOrganization sign-in connects company models to this computer. ${kind === "companion" ? "This disconnects desktop companion access and restarts the app. You can pair again later." : "The hosted connection stays saved and can be selected again from the Server menu."} No remote bots, conversations or provider accounts are moved or deleted.`,
    });
    return response === 0;
  },
  saveEnvironments: persistEnvironments,
  disconnectAndRemember: async expected => {
    await updateSecureCredentialDocument(credentials => {
      const current = desktopCompanionAccess(credentials);
      if (!current || current.endpoint !== expected.endpoint || current.deviceId !== expected.deviceId || current.token !== expected.token) {
        throw new Error("The companion connection changed. Choose organization sign-in again.");
      }
      return withOrganizationRestartIntent(credentials);
    });
    desktopRemoteAccess = null;
  },
  clearRestartIntent: () => updateSecureCredentialDocument(credentials =>
    organizationRestartIntent(credentials) && !desktopCompanionAccess(credentials)
      ? withoutOrganizationRestartIntent(credentials) : credentials),
  openLocalSettings: async () => {
    if (!app.isPackaged) throw new Error("Organization sign-in requires the installed desktop app.");
    if (!serverReady) throw new Error("This installation is unavailable. Restart the app and try organization sign-in again.");
    if (desktopRemoteAccess || activeRemote(environmentsState)) throw new Error("Choose this computer before signing in with your organization.");
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : createWindow({ deferNavigation: true });
    const page = mainPage() ?? win.webContents;
    if (!page.isLoadingMainFrame() && senderIsLocal({ sender: page })) {
      page.send("app:open-settings", "organization");
    } else {
      // Personal's page, in the window or in its own view.
      navigateMainWindow(`${rendererOrigin()}/?desktop-settings=organization`, { reload: true });
    }
  },
  relaunch: relaunchAfterDesktopRemoteChange,
});

function queueOrganizationEntry(link) {
  if (!isOrganizationDeepLink(link)) return false;
  pendingOrganizationEntry = true;
  activateExistingWindow(BrowserWindow.getAllWindows());
  void deliverOrganizationEntry();
  return true;
}

async function deliverOrganizationEntry() {
  if (!organizationEntryReady || !pendingOrganizationEntry) return false;
  pendingOrganizationEntry = false;
  // Server mode: this computer's own organization sign-in does not apply.
  if (serverModeEnvironment(environmentsState)) {
    slog("organization entry ignored: server mode is on");
    return false;
  }
  let delivered = false;
  await workspaceMenuAction(async () => { delivered = await organizationEntry.request(); });
  return delivered;
}

function openWorkspaceSettings(computerId) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  // Server mode: the server's own Settings open, on its page.
  const locked = serverModeEnvironment(environmentsState);
  if (locked) {
    if (environmentsState.activeId !== locked.id) {
      persistEnvironments(withActive(environmentsState, locked.id));
      navigateMainWindow(locked.origin);
    }
    mainPage()?.send("app:open-settings", "organization");
    return;
  }
  const page = mainPage();
  if (page && senderIsLocal({ sender: page })) {
    page.send("workspaces:open-settings", typeof computerId === "string" ? computerId : null);
  } else {
    persistEnvironments(withActive(environmentsState, LOCAL_ID));
    navigateMainWindow(`${rendererOrigin()}/?desktop-settings=workspaces${typeof computerId === "string" ? `&share-computer=${encodeURIComponent(computerId)}` : ""}`);
  }
}

async function addServerFromClipboard() {
  try {
    return await connectHostedWorkspace(await clipboard.readText());
  } catch (error) {
    await dialog.showMessageBox({ type: "info", message: "Could not connect to the server", detail: `${error.message}\nYou can also choose Connect to a server to enter an address in Settings.` });
    return false;
  }
}

async function connectHostedWorkspace(input, name) {
  requireNotServerMode();
  const { link, problem } = readHostedWorkspaceLink(input);
  if (!link) throw new Error(problem);
  const host = new URL(link.origin).host;
  const { response } = await dialog.showMessageBox({
    type: "question",
    buttons: ["Connect", "Cancel"],
    defaultId: 0,
    cancelId: 1,
    message: `Connect to ${host}?`,
    detail: link.code
      ? "The pairing code in the link is used once, then this app stays signed in to that server."
      : "The link has no pairing code; the server will ask for one.",
  });
  if (response !== 0) return false;
  let next = withEnvironment(environmentsState, { origin: link.origin, name }, () => randomUUID());
  const added = next.environments.find((e) => e.origin === link.origin);
  next = withActive(next, added.id);
  persistEnvironments(next);
  navigateMainWindow(link.url);
  return true;
}

/** Whether a saved server signs people in with Perspicax (its public
 * descriptor), for the Forget dialog. Unreachable reads as no. */
/** The launch screen's choice, from this computer's own server (null when
 * it does not answer). */
async function localLaunchMode() {
  try {
    const response = await fetch(`http://127.0.0.1:${SERVER_PORT}/api/config`, { signal: AbortSignal.timeout(3_000), redirect: "error" });
    const mode = response.ok ? (await response.json())?.onboarding?.launchMode : null;
    return mode === "server" || mode === "solo" ? mode : null;
  } catch {
    return null;
  }
}

/** A server saved before organization servers were marked (`org: true`) is
 * drawn from the server's own page, without the desktop bridge: no floating
 * mascot, no server mode. Probe it once at launch and upgrade the save
 * (environments.cjs withOrganizationUpgrade); when the window already shows
 * that server, reload it so it gets this app's bundle and bridge. */
async function upgradeSavedOrganizationServers() {
  const pending = environmentsState.environments.filter((entry) => entry.org !== true);
  const orgOrigins = new Set();
  for (const entry of pending) if (await isOrganizationServer(entry.origin)) orgOrigins.add(entry.origin);
  const serverModeChosen = !serverModeEnvironment(environmentsState) && orgOrigins.size ? (await localLaunchMode()) === "server" : false;
  const next = withOrganizationUpgrade(environmentsState, { orgOrigins, serverModeChosen });
  if (next === environmentsState) return;
  try {
    persistEnvironments(next);
  } catch (error) {
    slog(`organization server upgrade not saved: ${error?.message ?? error}`);
    return;
  }
  slog(`organization servers marked: ${[...orgOrigins].join(", ")}${serverModeEnvironment(next) ? " (server mode)" : ""}`);
  // Each upgraded server whose page is open is loaded again, on screen or
  // not, so it gets this app's bundle and bridge.
  for (const origin of orgOrigins) {
    const page = pageContexts?.contentsFor(origin);
    // the page on screen only: the bundle is served while it is on screen
    if (!page || page !== mainPage()) continue;
    let current = null;
    try { current = new URL(page.getURL()); } catch {}
    if (current?.origin === origin) void page.loadURL(current.href).catch(() => {});
  }
}

async function isOrganizationServer(origin) {
  try {
    const response = await fetchEnvironmentDescriptor(origin, { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(3_000) });
    return response.ok && (await response.json())?.identity?.kind === "perspicax";
  } catch {
    return false;
  }
}

// A saved server hears the microphone only once the person said yes: asked on
// its first Live call (one dialog per server at a time), remembered on its
// record so forgetting the server takes it back. "Don't Allow" holds until the
// app quits or the server is forgotten, so a page cannot keep re-asking.
const remoteMicrophoneAsks = new Map();
const remoteMicrophoneRefused = new Set();
function askRemoteMicrophone(origin) {
  const env = activeEnvironment(environmentsState);
  if (!env || env.origin !== origin || env.microphone === true || remoteMicrophoneRefused.has(origin)) return null;
  if (!remoteMicrophoneAsks.has(origin)) {
    const ask = (async () => {
      const options = {
        type: "question",
        buttons: ["Allow", "Don’t Allow"],
        defaultId: 1,
        cancelId: 1,
        message: `Allow “${env.name}” to use the microphone?`,
        detail: `${new URL(origin).host} wants to hear you for a Live call. Allow only a server you trust; this app remembers your answer for this server until you forget it.`,
      };
      const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
      const { response } = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
      if (response !== 0) return void remoteMicrophoneRefused.add(origin);
      // Saved on the same record only if it is still there (not forgotten meanwhile).
      if (environmentsState.environments.some((e) => e.id === env.id && e.origin === origin)) persistEnvironments(withMicrophone(environmentsState, env.id));
    })().finally(() => remoteMicrophoneAsks.delete(origin));
    remoteMicrophoneAsks.set(origin, ask);
  }
  return remoteMicrophoneAsks.get(origin);
}

async function forgetEnvironment(id, purge = false) {
  const env = environmentsState.environments.find((e) => e.id === id);
  if (!env) return;
  // Forgetting the server-mode server is leaving server mode.
  if (serverModeEnvironment(environmentsState)?.id === id) {
    await leaveServerMode();
    return;
  }
  // The environment this app is running on has no child to move away from
  // and no folder this dialog could safely remove: switching away is the
  // step that must come first. The UI hides the button; this is the guard.
  if (env.kind === "local" && environmentsState.activeId === id) return { ok: false, error: "active" };
  // A local entry has no server to sign out of; its confirmation is the
  // Settings keep-or-delete-files panel. Only the remote wording belongs
  // in a native dialog.
  if (env.kind !== "local") {
    const { response } = await dialog.showMessageBox({
      type: "warning",
      buttons: ["Forget", "Cancel"],
      defaultId: 1,
      cancelId: 1,
      message: `Forget “${env.name}”?`,
      detail: forgetDetail(await isOrganizationServer(env.origin)),
    });
    if (response !== 0) return;
  }
  sharingController().forget(env);
  remoteMicrophoneRefused.delete(env.origin);
  const wasActive = environmentsState.activeId === id;
  if (purge === true && env.kind === "local") {
    // Delete the environment's data dir only when its name is unmistakably
    // a Sagax data dir (`.sagax-…`, or an older `.openmausbot-…`) and it is
    // not (or inside) this app's own
    // default dir — "This computer" must never be rm -rf'd from here.
    // Until the delete has actually happened the entry stays: a failed
    // purge must not silently orphan the folder behind the registry's back.
    if (localSwitchInFlight) return { ok: false, error: "busy" };
    const resolved = path.resolve(env.dataDir);
    const root = path.resolve(desktopDataDir());
    // Canonical compare: a symlink named like a data dir must not let the
    // guard mistake it for a safe target (or miss a real one). realpath
    // throws on a missing folder, which rm's force:true then removes anyway.
    const canonical = (dir) => { try { return fs.realpathSync(dir); } catch { return dir; } };
    const resolvedCanon = canonical(resolved);
    const rootCanon = canonical(root);
    if (runningDataDir && canonical(runningDataDir) === resolvedCanon) return { ok: false, error: "active" };
    if (/^\.(?:sagax|openmausbot)/.test(path.basename(resolved)) && resolvedCanon !== rootCanon && !resolvedCanon.startsWith(rootCanon + path.sep)) {
      try {
        await fs.promises.rm(resolved, { recursive: true, force: true });
      } catch (error) {
        slog(`forget environment: purge failed (${error?.message ?? error})`);
        return { ok: false, error: "purge" };
      }
    } else {
      slog(`forget environment: purge skipped for ${env.dataDir}`);
    }
  }
  persistEnvironments(withoutEnvironment(environmentsState, id));
  // Its page closes with it, on screen or not; the other accounts' stay.
  if (env.origin) pageContexts?.drop(env.origin);
  // Leave a removed workspace immediately; forgetting an inactive connection
  // must not reload the local app or discard a Settings form/chat draft.
  if (wasActive) navigateMainWindow(activeOrigin());
  if (!env.origin) return { ok: true };
  // The person's memory copy from that server leaves with them.
  void orgMemoryCache().forgetSource(env.origin).catch(() => {});
  try {
    // Revoke the session on the server while the cookie is still here.
    const response = await session.defaultSession.fetch(`${env.origin}/api/auth/logout`, { method: "POST", credentials: "include", headers: { origin: env.origin }, signal: AbortSignal.timeout(5_000), bypassCustomProtocolHandlers: true });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    slog(`forget server: logout skipped (${error?.message ?? error})`);
    await dialog.showMessageBox({ type: "warning", message: "Connection forgotten; server sign-out could not be confirmed", detail: "Computer sharing is stopped. Revoke this desktop’s session on that server when it is reachable again." });
  }
  try {
    // Logout clears this server's exact cookie. Cookie storage is host-wide,
    // not port-scoped: clearing it here would sign out other saved workspaces.
    await session.defaultSession.clearStorageData({ origin: env.origin, storages: ["localstorage", "indexdb", "serviceworkers", "cachestorage"] });
  } catch (error) {
    slog(`forget server: storage clear failed: ${error?.message ?? error}`);
  }
  return { ok: true };
}

/**
 * Displays the native context menu for editable fields, links, selections and
 * images (Copy Image), enabling paste if text or a clipboard image is available.
 *
 * @param {Electron.BrowserWindow} win - Target browser window.
 * @param {Electron.ContextMenuParams} params - Context menu parameters from Electron.
 * @returns {Promise<void>}
 */
async function showContextMenu(win, params, contents = win.webContents) {
  // nothing actionable here — no menu at all, rather than a wall of
  // disabled items
  if (!hasContextMenu(params)) return;
  const menuItems = [];
  // an image in a conversation: Copy Image (#5226)
  const imageItems = imageMenuItems(params, contents);
  if (imageItems.length) menuItems.push(...imageItems, { type: "separator" });
  if (params.misspelledWord) {
    for (const suggestion of params.dictionarySuggestions.slice(0, 5)) {
      menuItems.push({
        label: suggestion,
        click: () => contents.replaceMisspelling(suggestion),
      });
    }
    if (menuItems.length) menuItems.push({ type: "separator" });
  }
  if (params.linkURL) {
    menuItems.push(
      { label: "Copy Link", click: () => { void clipboard.writeText(params.linkURL); } },
      { type: "separator" },
    );
  }
  // the text entries only where there is text to act on: an image alone
  // gets its own entries, not a wall of disabled ones
  if (textMenuTarget(params)) {
    menuItems.push(
      { label: "Undo", role: "undo", enabled: params.editFlags.canUndo },
      { label: "Redo", role: "redo", enabled: params.editFlags.canRedo },
      { type: "separator" },
      { label: "Cut", role: "cut", enabled: params.editFlags.canCut },
      { label: "Copy", role: "copy", enabled: params.editFlags.canCopy },
      await pasteMenuItem(params, clipboard, contents),
      { label: "Paste and Match Style", role: "pasteAndMatchStyle", enabled: params.editFlags.canPaste },
      { type: "separator" },
      { label: "Select All", role: "selectAll", enabled: params.editFlags.canSelectAll },
    );
  } else if (menuItems.at(-1)?.type === "separator") {
    menuItems.pop();
  }
  if (win.isDestroyed()) return;
  Menu.buildFromTemplate(menuItems).popup({ window: win, frame: params.frame });
}

/**
 * The rules every page of the main window follows, the window's own and each
 * account's view: links open in the browser, a page navigates within its own
 * account only, no saved server is embedded, sign-in opens in the system
 * browser, load recovery, context menu. Only the page on screen names the
 * window, drives the floating windows or reports an unreachable server.
 */
function wireAccountPage(win, contents) {
  contents.on("page-title-updated", event => {
    // Only the page on screen names the window; a hidden account's never does.
    if (contents === win.webContents && contents === mainPage() && !desktopRemoteAccess && !activeEnvironment(environmentsState)) return;
    event.preventDefault();
    if (contents === mainPage()) win.setTitle(workspaceWindowTitle(environmentsState, desktopRemoteAccess));
  });
  // Another server in this window: the previous server's Data windows go.
  contents.on("did-navigate", (_event, url) => {
    if (contents !== mainPage()) return;
    dataWindows.mainNavigated(url);
    artifactWindows.mainNavigated(url);
  });
  contents.on("render-process-gone", () => {
    // A hidden account's page that died is opened again on its next switch.
    if (contents !== mainPage()) {
      if (contents !== win.webContents) pageContexts?.drop(pageContexts.originOf(contents));
      return;
    }
    retroAssistantWindow.mainWindowGone();
    floatingBotWindows.mainWindowGone();
    // the artifact windows are driven by this page: they go with it and the
    // page opens them again when it is back
    artifactWindows.mainWindowGone();
    mascotHotkey.disable();
    clearBotRoster();
  });

  contents.setWindowOpenHandler(({ url }) => {
    try {
      void shell.openExternal(externalOpenUrl(url)).catch(() => {
        console.warn("The external web link could not be opened");
      });
    } catch {
      // Reject non-web links and embedded credentials without opening them.
    }
    return { action: "deny" };
  });
  // A page navigates within its own account only. Switching is a native
  // action, not a redirect/link from a remote page to the local bridge.
  const guardNavigation = (event, url) => {
    // "Sign in with Pulsatrix" on a saved organization server: the identity
    // provider's page opens in the system browser, never in this
    // preload-bearing window nor any other of this app
    // (electron/oidc-system-sign-in.cjs).
    const loginStart = oidcSignInModule.oidcLoginStartUrl(url, environmentsState);
    if (loginStart) {
      event.preventDefault();
      void startPulsatrixSignIn(win, loginStart);
      return;
    }
    let origin = null;
    try {
      origin = new URL(url).origin;
    } catch {}
    const own = pageContexts?.originOf(contents) ?? null;
    if (own ? origin === own : workspaceNavigationAllowed(url, environmentsState, rendererOrigin())) return;
    event.preventDefault();
    slog(`blocked navigation to ${origin ?? "an invalid address"}`);
  };
  contents.on("will-navigate", guardNavigation);
  contents.on("will-redirect", guardNavigation);
  // Subframes: a page may not embed the local server, or any other saved
  // server, inside this preload-bearing window.
  // A published page's frame (its guard, and the note the bundled UI handler
  // needs) is watched for every window in one place: installPageFrameWatch
  // (electron/page-frames.mjs), never here.
  contents.on("will-frame-navigate", (details) => {
    if (details.isMainFrame) return;
    let target = null;
    let page = null;
    try {
      target = new URL(details.url).origin;
      page = new URL(contents.getURL()).origin;
    } catch {}
    if (!target || !page || target === page) return;
    if (target === rendererOrigin() || allowedOrigins(environmentsState, rendererOrigin()).has(target)) {
      details.preventDefault();
      slog(`blocked subframe navigation to ${details.url}`);
    }
  });
  if (app.isPackaged) installLoadRecovery(win, contents);
  contents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return; // -3: aborted by a newer navigation
    // A hidden account's page that cannot reach its server: no dialog, no
    // switch; its next switch opens it again.
    if (contents !== mainPage()) {
      const own = pageContexts?.originOf(contents);
      if (own && contents !== win.webContents && own !== rendererOrigin()) {
        slog(`a hidden account's server is unreachable (${errorDescription}); its page closes until the next switch`);
        pageContexts.drop(own);
      }
      return;
    }
    const remote = activeRemote(environmentsState);
    if (!remote) return;
    let origin = null;
    try {
      origin = new URL(validatedURL).origin;
    } catch {}
    if (origin !== remote.origin) return;
    // Server mode has no Local to fall back to: the page says the server is
    // unreachable and Settings > General > Server > Change still works.
    if (serverModeEnvironment(environmentsState)) {
      slog(`server-mode server unreachable (${errorDescription})`);
      return;
    }
    slog(`remote server unreachable (${errorDescription}); back to Local`);
    void dialog.showMessageBox({
      type: "warning",
      message: `${remote.name} is not reachable`,
      detail: unreachableServerDetail({ errorDescription, origin: validatedURL }),
    });
    void workspaceMenuAction(() => switchEnvironment(LOCAL_ID));
  });
  // A pending link is handed over once the page has stopped loading. Not on
  // did-finish-load: Electron still reports the main frame as loading then,
  // and the hand-off's own guard would refuse it.
  contents.on("did-stop-loading", () => {
    deliverPackageInstall(win);
    deliverChatLink(win);
  });
  contents.on("did-finish-load", () => void offerComputerSharing(win, contents));

  // Native context menu for text inputs — without this, right-click does
  // nothing in the Electron window (no Cut/Copy/Paste/Select All).
  contents.on("context-menu", (_event, params) => {
    showContextMenu(win, params, contents).catch((error) => slog(`context menu: ${error?.message ?? error}`));
  });

}

/** The main window's pages, its own and each account's view. */
function mainPageWebPreferences() {
  return {
    contextIsolation: true,
    // Cache V8's compiled code from the very first load instead of after
    // a script has run hot a few times: the renderer bundle starts faster
    // from the second launch on (the reference design does the same).
    v8CacheOptions: "bypassHeatCheck",
    preload: path.join(__dirname, "preload.cjs"),
    // Settings > Appearance > Desktop: the spell checker (on by default);
    // macOS reads this when the window opens, the others also change live.
    spellcheck: readShellPreferences(app.getPath("userData")).spellcheck,
    additionalArguments: mainPageRendererArguments(app, rendererOrigin(), desktopRemoteAccess, softwareRendering),
  };
}

let firstWindowPending = true;

/**
 * Creates and initializes the primary Electron browser window and configures
 * its lifecycle hooks, context menus, and navigation guards.
 *
 * @returns {void}
 */
function createWindow({ deferNavigation = false } = {}) {
  // wasOpenedAtLogin lasts for the process. Even a deferred first window consumes the launch.
  // The windowless helper's window is the person's: shown, with its Dock icon (#6555).
  const quietLogin = !windowlessLaunch.windowOpens() && firstWindowPending && !deferNavigation && quietLoginHidesFirstWindow(app, app.getPath("userData"));
  firstWindowPending = false;
  const waitsForSkinSync = process.platform === "win32";
  const hiddenForPageLink = mainHiddenForPageLink;
  mainHiddenForPageLink = false;
  const stayHidden = hiddenForPageLink || quietLogin;
  const primary = screen.getPrimaryDisplay();
  const displays = [primary, ...screen.getAllDisplays().filter((display) => display.id !== primary.id)];
  const restored = resolveWindowState(readWindowState(), displays.map((display) => display.workArea));
  const win = new BrowserWindow({
    ...restored.bounds,
    minWidth: MIN_BOUNDS.width,
    minHeight: MIN_BOUNDS.height,
    // The renderer restores its persisted skin before mounting React and
    // mirrors it over desktop:skin. Keep Windows hidden until that handshake
    // recolors the native caption-button overlay, otherwise a saved light
    // skin still flashes the Midnight-black block on every cold start.
    show: false,
    icon: currentWindowIcon(),
    backgroundColor: "#070707",
    autoHideMenuBar: process.platform !== "darwin",
    ...windowChromeOptions(process.platform),
    webPreferences: mainPageWebPreferences(),
  });
  mainWindow = win;
  // One page per account (electron/page-contexts.mjs): the window's own page
  // is the first; each other account gets a view laid over it, the same
  // preload, the same rules, the same persistent session (each on its own
  // origin, so with its own cookie and storage).
  pageContexts?.reset();
  const contexts = createPageContexts({
    window: () => (mainWindow === win ? win : null),
    createView: () => {
      const view = new WebContentsView({ webPreferences: mainPageWebPreferences() });
      view.setBackgroundColor("#070707");
      return view;
    },
    onCreated: (contents) => wireAccountPage(win, contents),
    // what main kept for that account's page goes with it
    onDropped: (contents) => {
      serverUnavailableWindows.delete(contents);
      pageUnreadCounts.delete(contents);
      pageRosters.delete(contents);
      pageSkins.delete(contents);
      showPageUnreadCount();
    },
    log: slog,
  });
  pageContexts = contexts;
  for (const event of ["resize", "maximize", "unmaximize", "enter-full-screen", "leave-full-screen", "restore"]) {
    win.on(event, () => contexts.layout());
  }
  win.on("focus", () => { desktopAttention.settle(); usageTray.refresh(); });
  win.on("close", (event) => {
    // macOS: the red button hides the window, as a chat app does, so its
    // page keeps the live stream and a nudge or a message still reaches
    // this computer. Quit (Cmd+Q, the Dock menu) closes it for real.
    if (process.platform === "darwin" && !desktopShutdownStarted && !quittingForUpdate && process.env.SAGAX_SMOKE_TEST !== "1") {
      event.preventDefault();
      if (win.isFullScreen()) {
        win.once("leave-full-screen", () => { if (!win.isDestroyed()) win.hide(); });
        win.setFullScreen(false);
      } else {
        win.hide();
      }
    }
  });
  win.setTitle(workspaceWindowTitle(environmentsState, desktopRemoteAccess));
  attachUpdaterWindow(win, { pages: () => contexts.openOrigins().map((origin) => contexts.contentsFor(origin)).filter(Boolean) });
  if (!waitsForSkinSync) {
    // No splash: the window opens straight on the app once its first paint
    // is ready (backgroundColor above avoids a white flash). Some Wayland
    // compositors never paint a hidden window, so a loaded page shows it too.
    const showWindow = () => {
      if (win.isDestroyed() || win.isVisible() || desktopShutdownStarted || stayHidden) return;
      win.show();
    };
    win.once("ready-to-show", showWindow);
    win.webContents.once("did-finish-load", () => setTimeout(showWindow, 500).unref?.());
  } else {
    // A broken renderer or preload must not strand the app as an invisible
    // process. Normal startup shows from desktop:skin almost immediately;
    // this is only the bounded recovery path.
    const skinSyncFallback = setTimeout(() => {
      if (!win.isDestroyed() && !win.isVisible() && !stayHidden) win.show();
    }, 5_000);
    skinSyncFallback.unref?.();
    const clearSkinSyncFallback = () => clearTimeout(skinSyncFallback);
    win.once("show", clearSkinSyncFallback);
    win.once("closed", clearSkinSyncFallback);
  }
  installWindowStatePersistence(win);
  applyUnreadBadge(win);
  if (restored.maximized) win.maximize();
  win.once("closed", () => {
    if (mainWindow === win) mainWindow = null;
    contexts.reset();
    if (pageContexts === contexts) pageContexts = null;
    // the detached Hibou 98 assistant is driven by this window's page
    retroAssistantWindow.mainWindowGone();
    floatingBotWindows.mainWindowGone();
    // the artifact windows are driven by this window's page: none is left
    // behind to keep the app from quitting
    artifactWindows.mainWindowGone();
    mascotHotkey.disable();
    clearBotRoster();
  });
  wireAccountPage(win, win.webContents);

  // Packaged CI smoke hook. It validates the real renderer/preload bridge and
  // same-origin embedded server, then follows the normal window-close path.
  // No debugging port or sandbox override is needed.
  if (process.env.SAGAX_SMOKE_TEST === "1") {
    win.webContents.once("did-finish-load", async () => {
      try {
        const result = await win.webContents.executeJavaScript(`
          (async () => {
            if (!window.ogb?.getCapabilities) throw new Error("desktop preload bridge is unavailable");
            let crashPromise = null;
            if (${JSON.stringify(process.env.SAGAX_SMOKE_CUA === "1")}) {
              crashPromise = new Promise((resolve, reject) => {
                const timeout = setTimeout(() => {
                  unsubscribe?.();
                  reject(new Error("timed out waiting for CUA crash invalidation"));
                }, 10000);
                const unsubscribe = window.ogb.onCapabilitiesChanged((next) => {
                  if (next.localComputer.reasonCode !== "daemon-exited") return;
                  clearTimeout(timeout);
                  unsubscribe();
                  resolve(next.localComputer.reasonCode);
                });
              });
            }
            const [initialCapabilities, healthResponse, ownerMutationResponse] = await Promise.all([
              window.ogb.getCapabilities(),
              fetch("/api/health"),
              fetch("/api/auth/stream-ticket", { method: "POST" }),
            ]);
            if (!healthResponse.ok) {
              throw new Error(\`health request failed: \${healthResponse.status} \${healthResponse.statusText}\`);
            }
            const health = await healthResponse.json();
            if (!ownerMutationResponse.ok) {
              // #5320: print the refusal code and auth/capability state so a
              // hard-death 401 names the cause (product vs fixture).
              let refusal = null;
              try { refusal = await ownerMutationResponse.clone().json(); }
              catch { try { refusal = await ownerMutationResponse.text(); } catch { refusal = null; } }
              const sessionProbe = await fetch("/api/auth/session")
                .then(async (response) => ({
                  status: response.status,
                  body: await response.json().catch(() => null),
                }))
                .catch((error) => ({ error: String(error?.message ?? error) }));
              throw new Error(JSON.stringify({
                message: "desktop mutation capability failed",
                status: ownerMutationResponse.status,
                statusText: ownerMutationResponse.statusText,
                refusal,
                refusalCode: refusal && typeof refusal === "object" ? refusal.code ?? null : null,
                sessionProbe,
                cookie: document.cookie || "",
                initialCapabilities,
              }));
            }
            let capabilities = initialCapabilities;
            let cuaCrashReason = null;
            let cuaRetryStatus = null;
            if (crashPromise) {
              if (!initialCapabilities.localComputer.available) {
                throw new Error("CUA was not ready before the simulated crash");
              }
              cuaCrashReason = await crashPromise;
              cuaRetryStatus = await window.ogb.localControl.retry();
              capabilities = await window.ogb.getCapabilities();
            }
            return {
              initialCapabilities,
              capabilities,
              cuaCrashReason,
              cuaRetryStatus,
              health,
              location: window.location.href,
              title: document.title,
            };
          })()
        `);
        const expectedLocation = `http://127.0.0.1:${SERVER_PORT}/`;
        if (result.location !== expectedLocation) {
          throw new Error(
            `unexpected packaged renderer URL: ${result.location} (expected ${expectedLocation})`,
          );
        }
        if (process.env.SAGAX_SMOKE_BUNDLED_CUA === "1") {
          const connection = await cuaReady;
          const expectedDriver = path.join(
            process.resourcesPath,
            "cua-linux-x64",
            "cua-driver",
          );
          let exactBundledPath = false;
          try {
            exactBundledPath =
              Boolean(connection?.driver?.path) &&
              fs.realpathSync(connection.driver.path) === fs.realpathSync(expectedDriver);
          } catch {}
          result.cuaRuntime = {
            driverSource: connection?.driver?.source,
            exactBundledPath,
            appImagePrivateStage:
              Boolean(process.env.APPIMAGE) &&
              connection?.driver?.path !== expectedDriver &&
              path.basename(path.dirname(connection?.driver?.path ?? "")).startsWith(
                APPIMAGE_CUA_STAGE_PREFIX,
              ),
            driverPath: connection?.driver?.path,
            driverVersion: connection?.driver?.version,
            daemonPid: connection?.daemon?.pid,
            socketPath: connection?.daemon?.socketPath,
            pidFile: connection?.daemon?.socketPath
              ? path.join(path.dirname(connection.daemon.socketPath), "driver.pid")
              : undefined,
            mcpEnv: connection?.mcp?.env,
          };
        }
        result.hardwareAccelerationEnabled = app.isHardwareAccelerationEnabled();
        result.displayMediaRequests = displayMediaRequestCount;
        console.log(`[smoke] renderer-ready ${JSON.stringify(result)}`);
      } catch (error) {
        console.error(`[smoke] renderer-failed ${error?.stack ?? error}`);
      } finally {
        if (process.env.SAGAX_SMOKE_KEEP_OPEN !== "1") win.close();
      }
    });
  }

  const remote = activeRemote(environmentsState);
  if (!serverReady && (desktopRemoteAccess || (app.isPackaged && !remote))) serverUnavailableWindows.add(win);
  // The confirmed native organisation action supplies the fixed local URL.
  if (deferNavigation) return win;
  // The window's own page is the account it opens on (page-contexts.mjs).
  if (desktopRemoteAccess) {
    contexts.setHome(rendererOrigin());
    win.loadURL(serverReady ? `http://127.0.0.1:${SERVER_PORT}` : buildErrorPage({ allPortsOccupied: serverStartConflictOnly }));
  } else if (remote) {
    contexts.setHome(remote.origin);
    void win.loadURL(remote.origin).catch(() => {});
  } else if (app.isPackaged) {
    contexts.setHome(rendererOrigin());
    win.loadURL(serverReady ? `http://127.0.0.1:${SERVER_PORT}` : buildErrorPage({ allPortsOccupied: serverStartConflictOnly }));
  } else {
    contexts.setHome(rendererOrigin());
    win.loadURL(DEV_URL);
  }
  // The other accounts' pages open hidden once this one is up, so the first
  // switch to them is as instant as the next ones.
  win.webContents.once("did-finish-load", () => {
    const timer = setTimeout(() => prepareOtherAccounts(contexts), 3_000);
    timer.unref?.();
  });
  return win;
}

/** Open Personal's page hidden when this computer's server runs, so the
 * first switch to it is instant too. An organization server's page is never
 * prepared hidden: it must load through this app's bundle, which is served
 * only while that server is on screen (syncBundledUi). Never in companion
 * client mode (its one page is the remote desktop). */
function prepareOtherAccounts(contexts) {
  if (contexts !== pageContexts || desktopRemoteAccess || desktopShutdownStarted) return;
  const accounts = serverReady || !app.isPackaged ? [rendererOrigin()] : [];
  for (const origin of accounts) {
    if (contexts.contentsFor(origin)) continue;
    if (contexts.prepare(origin)) slog(`account: ${origin === rendererOrigin() ? "Personal" : origin} opened hidden, ready for a switch`);
  }
}

// /pair in the main window asks whether the credential in its address is the
// one this app just handed it from a sign-in return (PairPage). Only the main
// window's top frame, on the origin of that return, can claim it, once.
ipcMain.handle("auth-return:take", (event, code) => {
  const page = mainPage();
  if (!page || event.sender !== page || event.senderFrame !== page.mainFrame) {
    signInLog("a page that is not the main window's top frame asked to redeem a returned credential: refused");
    return false;
  }
  let origin;
  try {
    origin = new URL(event.senderFrame.url).origin;
  } catch {
    return false;
  }
  const handed = signInHandoff.redeem(origin, code);
  signInLog(`/pair on ${origin} asked to redeem a returned credential: ${handed ? "confirmed" : "refused (not handed over, another origin or expired)"}`);
  return handed;
});

// The waiting state of "Sign in with Pulsatrix" for /pair in the main window:
// read it, cancel it, or open the browser again. Main window, top frame only.
function signInSender(event) {
  const page = mainPage();
  return Boolean(page) && event.sender === page && event.senderFrame === page.mainFrame;
}
ipcMain.handle("pulsatrix-sign-in:state", (event) => (signInSender(event) ? signInState : { status: "idle" }));
ipcMain.handle("pulsatrix-sign-in:cancel", (event) => {
  if (!signInSender(event)) return false;
  cancelPulsatrixSignIn();
  return true;
});
ipcMain.handle("pulsatrix-sign-in:reopen", async (event) => {
  if (!signInSender(event) || !currentSignIn) return false;
  await shell.openExternal(currentSignIn.url);
  return true;
});

// Local-control screen preview — served from the main process so the Screen
// Recording permission prompt attributes to the app, never the server.
// Windows captures without a permission step; Linux has its own preview.
// localOnly: the full frame is for the local page only. On this app's bundle
// drawn on the organization server the bot panel's Computer window shows
// this computer through screen:thumbnail below (#3565).
ipcMain.handle("screen:frame", localOnly("screen:frame", async () => {
  if (process.platform !== "darwin" && process.platform !== "win32") return null;
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: { width: 1280, height: 800 },
  });
  // Without Screen Recording permission macOS hands back an empty thumbnail,
  // whose data URL is a blank "data:image/png;base64,": that is no frame.
  const thumbnail = sources[0]?.thumbnail;
  return thumbnail && !thumbnail.isEmpty() ? thumbnail.toDataURL() : null;
}));

// The bot panel's Computer row thumbnail of this computer: a 320x200 JPEG,
// only once Screen Recording is granted (never the capture that prompts).
ipcMain.handle("screen:thumbnail", desktopUiOnly("screen:thumbnail", async () => {
  const screenStatus = process.platform === "darwin" ? systemPreferences.getMediaAccessStatus("screen") : undefined;
  return captureScreenThumbnail({
    platform: process.platform,
    screenStatus,
    getSources: (options) => desktopCapturer.getSources(options),
    hostName: os.hostname(),
  }).catch(() => null);
}));

// Onboarding permission checks. Status reads are free; the mic request
// pops the real TCC prompt attributed to the app.
//
// Screen Recording deliberately has NO request path here. On macOS 15+
// every pre-grant mechanism is broken: getMediaAccessStatus("screen")
// wraps CGPreflightScreenCaptureAccess, which caches per-process (stays
// "denied" for the whole session after the user grants); a helper child
// binary gets TCC-attributed to ITSELF on macOS 26, not the app, and
// plain executables no longer appear in the Settings pane at all; and
// Sequoia+ re-prompts periodically regardless, so a pre-grant expires.
// The one reliable path is the first real in-process capture
// (screen:frame above / getDisplayMedia via the handler below) — macOS
// prompts then, attributed correctly, at the moment of actual use. The
// perm:open-settings deep link stays as the repair path for denials.
// Copy the engine command, then open a blank terminal. Renderer-controlled
// text must never become a process argument: the user reviews and pastes it.
// Returns false when the renderer should show the clipboard fallback.
ipcMain.handle("engine:open-terminal", localOnly("engine:open-terminal", async (_event, command) => {
  if (typeof command !== "string" || !command.trim()) return false;
  await clipboard.writeText(command);
  return openBlankTerminal();
}));

// Fallback for the renderer's copy button when the web Clipboard API rejects
// (unfocused page, denied permission). Plain text only; resolves false on failure.
ipcMain.handle("clipboard:write-text", localOnly("clipboard:write-text", (_event, text) => writeClipboardText(clipboard, text)));
// The sidebar and open conversation as this computer's page last showed them (electron/ui-snapshot.mjs):
// this computer's own data folder only, never in server mode.
const uiSnapshotStore = createUiSnapshotStore({
  dir: path.join(app.getPath("userData"), "ui-snapshot"),
  dataDir: () => (serverModeEnvironment(environmentsState) || desktopRemoteAccess ? null : runningDataDir ?? desktopDataDir()),
  safeStorage,
});
ipcMain.handle("ui-snapshot:read", localOnly("ui-snapshot:read", () => uiSnapshotStore.read()));
ipcMain.handle("ui-snapshot:write", localOnly("ui-snapshot:write", (_event, text) => uiSnapshotStore.write(text)));
ipcMain.handle("ui-snapshot:clear", localOnly("ui-snapshot:clear", () => uiSnapshotStore.clear()));

// Per-loopback-server API keys for local models (Settings > Computer). These
// run through the desktop UI only (the local page, or this app's bundle on an
// organization server): a key is kept encrypted on THIS computer
// and never leaves it. The renderer only ever learns WHICH bases have a key,
// never the key value. Setting or clearing a key re-probes at once, so a
// server that was "needs an API key" turns into a listed one without waiting.
// Plugins > This Mac with an organization server: the Apple apps live here,
// so the setup pages read and change them over IPC (electron/mac-apps.mjs).
// Status reads the real Automation grant from macOS (helper "status", never a
// prompt), so a grant or refusal made in System Settings shows on focus.
ipcMain.handle("mac-apps:status", desktopUiOnly("mac-apps:status", () => macAppsStatusLive(app.getPath("userData"), { platform: process.platform })));
// "Ask for access": the helper (a child of Sagax, so macOS files the grant
// under Sagax) sends the permission check that shows the macOS prompt.
ipcMain.handle("mac-apps:ask-automation", desktopUiOnly("mac-apps:ask-automation", async (_event, appId) => {
  await requestMacAppAutomation(app.getPath("userData"), appId, { platform: process.platform });
  return macAppsStatusLive(app.getPath("userData"), { platform: process.platform });
}));
ipcMain.handle("mac-apps:set", desktopUiOnly("mac-apps:set", (_event, appId, enabled) => {
  if (typeof enabled !== "boolean") throw new Error("enabled must be true or false");
  writeMacAppSettings(app.getPath("userData"), appId, { enabled });
  void desktopBridgeConnector?.reportMacApps?.().catch(() => {});
  return macAppsStatus(app.getPath("userData"), { platform: process.platform });
}));
ipcMain.handle("mac-apps:test", desktopUiOnly("mac-apps:test", (_event, appId) => testMacApp(app.getPath("userData"), appId)));
// The renderer names the pane by its System Settings anchor, from the one map
// (shared/mac-apps-setup.ts macAppPrivacyAnchor); only a Privacy_ anchor opens.
ipcMain.handle("mac-apps:open-settings", desktopUiOnly("mac-apps:open-settings", (_event, anchor) => {
  if (process.platform !== "darwin") return false;
  if (typeof anchor !== "string" || !/^Privacy_[A-Za-z]+$/.test(anchor)) return false;
  return shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${anchor}`).then(() => true);
}));
agentSessions.registerIpc(ipcMain, desktopUiOnly);
ipcMain.handle("local-models:key-bases", desktopUiOnly("local-models:key-bases", () => desktopBridgeLocalModelKeys().bases()));
ipcMain.handle("local-models:set-key", desktopUiOnly("local-models:set-key", async (_event, base, key) => {
  const ok = await desktopBridgeLocalModelKeys().set(base, key);
  if (ok) await desktopBridge().refreshLocalModels({ force: true }).catch(() => {});
  return ok;
}));
ipcMain.handle("local-models:clear-key", desktopUiOnly("local-models:clear-key", async (_event, base) => {
  await desktopBridgeLocalModelKeys().clear(base);
  await desktopBridge().refreshLocalModels({ force: true }).catch(() => {});
  return true;
}));

// OAuth/connect links are returned asynchronously, after Chromium's direct
// click gesture has ended. Opening them through window.open can therefore be
// rejected as a popup before setWindowOpenHandler ever sees the URL. Keep the
// renderer sandboxed and let the main process open only ordinary web links.
// A bot's working folder: the native picker, so the path is real and the
// user never types one. Returns null when they cancel.
ipcMain.handle("desktop:pick-folder", localOnly("desktop:pick-folder", async (event, current) => {
  const win = BrowserWindow.fromWebContents(event.sender) ?? undefined;
  const result = await dialog.showOpenDialog(win, {
    title: "Choose a working folder",
    properties: ["openDirectory", "createDirectory"],
    ...(typeof current === "string" && current ? { defaultPath: current } : {}),
  });
  return result.canceled ? null : (result.filePaths[0] ?? null);
}));

// A terminal standing in a folder the person already chose (the Environment
// pod's "Open in terminal"). The folder is checked before anything runs.
ipcMain.handle("desktop:open-terminal", localOnly("desktop:open-terminal", async (_event, folder) => {
  const { openTerminalAt } = await import("./terminal-launch.mjs");
  return openTerminalAt(folder);
}));

// One-click bug-report bundle. Secrets are never read; the report is
// redacted again on the way out (diagnostics.mjs). null means the user
// cancelled the save dialog.
ipcMain.handle("desktop:export-diagnostics", localOnly("desktop:export-diagnostics", async (event) => {
  const owner = BrowserWindow.fromWebContents(event.sender) ?? undefined;
  const report = await gatherDiagnostics();
  const result = await dialog.showSaveDialog(owner, {
    title: "Export diagnostics",
    defaultPath: diagnosticsFileName(),
    filters: [{ name: "Text", extensions: ["txt"] }],
  });
  if (result.canceled || !result.filePath) return null;
  writePrivateFile(result.filePath, report);
  return result.filePath;
}));

// "Download logs" (Settings > General > Advanced): the recent logs in one
// text file where the person picks, never sent anywhere. The renderer hands
// its own console lines (already redacted); main reads the server's log
// window and tails here, and log-bundle.mjs redacts every line again.
// null means the person cancelled the save dialog.
ipcMain.handle("desktop:export-logs", localOnly("desktop:export-logs", async (event, rendererLines) => {
  const owner = BrowserWindow.fromWebContents(event.sender) ?? undefined;
  const ringDir = path.join(desktopDataDir(), "server-log");
  const ring = ["previous.jsonl", "current.jsonl"]
    .map((name) => readSafeLogTail(path.join(ringDir, name), 2 * 1024 * 1024)?.tail ?? "")
    .join("\n");
  const bundle = buildLogBundle({
    appInfo: {
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      osRelease: os.release(),
      electron: process.versions.electron,
      node: process.versions.node,
      packaged: app.isPackaged,
      uptimeSeconds: Math.round(process.uptime()),
    },
    serverRing: ring,
    serverLogTail: readSafeLogTail(path.join(LOG_DIR, "server.log"))?.tail ?? "",
    rendererLines: sanitizeRendererLines(rendererLines),
    updaterLogTail: readSafeLogTail(path.join(LOG_DIR, "updater.log"))?.tail ?? "",
    desktopLogTail: readSafeLogTail(DESKTOP_CRASH_LOG)?.tail ?? "",
  });
  const result = await dialog.showSaveDialog(owner, {
    title: "Download logs",
    defaultPath: path.join(app.getPath("downloads"), logBundleFileName()),
    filters: [{ name: "Text", extensions: ["txt"] }],
    properties: ["createDirectory", "showOverwriteConfirmation"],
  });
  if (result.canceled || !result.filePath) return null;
  writePrivateFile(result.filePath, bundle);
  return result.filePath;
}));

// Bots hand users files as markdown links to paths inside the Sagax
// home (workspaces, attachments). As plain anchors those resolved against the
// page origin, so the click opened http://127.0.0.1:8799<path> in the default
// browser and the server's SPA fallback answered with index.html — a second
// copy of the chat UI instead of the file. Ask where to put it and copy it
// there instead: a save dialog tells the user the file landed somewhere and
// where, which a silent copy into ~/Downloads does not. The path is
// renderer-controlled, so it must resolve inside the data folder and be a
// regular file — never a symlink escape or directory.
ipcMain.handle("desktop:save-file", localOnly("desktop:save-file", async (event, rawPath) => {
  return withSavableFile(rawPath, { home: os.homedir() }, async ({ defaultName, copyTo }) => {
    const parent = BrowserWindow.fromWebContents(event.sender);
    const defaultPath = await defaultSaveName(app.getPath("downloads"), defaultName);
    const choice = await dialog.showSaveDialog(parent ?? undefined, {
      title: "Where do you want to save it?",
      message: "Where do you want to save it?",
      defaultPath,
      buttonLabel: "Save",
      properties: ["createDirectory", "showOverwriteConfirmation"],
    });
    // Cancelling is a decision, not a failure — the bubble stays quiet.
    if (choice.canceled || !choice.filePath) return null;
    await copyTo(choice.filePath);
    shell.showItemInFolder(choice.filePath);
    return choice.filePath;
  });
}));

// The PDF viewer's "Open in default app". The page sends the PDF's bytes and
// a display name, never a path (open-pdf.mjs): main checks the signature and
// size, writes a new .pdf in a private temp folder and opens that one file.
// The desktop's own UI only (local page or this app's bundle on the
// organization server): the person is looking at this PDF on this computer.
ipcMain.handle("desktop:open-pdf", desktopUiOnly("desktop:open-pdf", async (_event, bytes, name) => {
  return openPdfInDefaultApp(bytes, name, { openPath: (file) => shell.openPath(file) });
}));

// Settings > Memory: the local cache of the organization memory for
// Obsidian (org-memory-cache.mjs). Since 2026-10-14 it sets itself up: main
// asks the active organization server, with the person's own session
// cookie, for their memory sync token (POST /api/me/memory-sync-token). The
// token goes from that answer to safeStorage, never to the page, a log or
// an error. Nothing here reads or opens a path or an address the page names.
let orgMemoryCacheInstance = null;
async function orgMemoryServerCall(method) {
  const origin = currentBundledOrigin;
  if (!origin) return { status: 403, body: { code: "identity_perspicax" } };
  // main's own calls never go through the bundled-UI handler (bundled-ui.cjs)
  const response = await session.defaultSession.fetch(`${origin}/api/me/memory-sync-token`, {
    method, credentials: "include", redirect: "error", cache: "no-store", bypassCustomProtocolHandlers: true,
    headers: { origin, accept: "application/json", ...(method === "POST" ? { "content-type": "application/json" } : {}) },
    ...(method === "POST" ? { body: "{}" } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  let body = null;
  try { body = JSON.parse(await response.text()); } catch { body = null; }
  return { status: response.status, body };
}
const orgMemoryCache = () => (orgMemoryCacheInstance ??= createOrgMemoryCache({
  userData: app.getPath("userData"),
  run: runQuiet,
  fetch: (url, init) => net.fetch(url, init),
  encrypt: (text) => safeStorage.encryptStringAsync(text),
  decrypt: async (data) => {
    const decrypted = await safeStorage.decryptStringAsync(data);
    return typeof decrypted === "string" ? decrypted : decrypted?.result;
  },
  orgServer: orgMemoryServerCall,
  source: () => currentBundledOrigin,
}));
// Security keys (electron/security-key-browser.mjs): the ceremony runs in
// the system browser, on localhost for the local page or on the
// organization server for its bundled page, then this app comes back.
const securityKeyBrowser = createSecurityKeyBrowser({
  openExternal: (url) => shell.openExternal(url),
  port: () => SERVER_PORT,
  isLocal: (event) => senderIsLocal(event),
  bundledOrigin: (event) => {
    try {
      const origin = new URL(event.senderFrame.url).origin;
      return origin === currentBundledOrigin ? origin : null;
    } catch {
      return null;
    }
  },
  focusApp: () => {
    if (mainWindow && !mainWindow.isDestroyed()) bringMainWindowForward(mainWindow);
  },
});
ipcMain.handle("security-key:open", desktopUiOnly("security-key:open", (event, pageUrl) => securityKeyBrowser.open(event, pageUrl)));
ipcMain.handle("security-key:returned", desktopUiOnly("security-key:returned", () => securityKeyBrowser.returned()));
ipcMain.handle("org-memory:state", desktopUiOnly("org-memory:state", () => orgMemoryCache().state()));
ipcMain.handle("org-memory:auto", desktopUiOnly("org-memory:auto", () => orgMemoryCache().auto()));
ipcMain.handle("org-memory:sync", desktopUiOnly("org-memory:sync", () => orgMemoryCache().sync()));
ipcMain.handle("org-memory:erase", desktopUiOnly("org-memory:erase", () => orgMemoryCache().erase()));
ipcMain.handle("org-memory:obsidian-config", desktopUiOnly("org-memory:obsidian-config", () => {
  orgMemoryCache().writeObsidianConfig();
  return orgMemoryCache().state();
}));
ipcMain.handle("org-memory:open-obsidian", desktopUiOnly("org-memory:open-obsidian", async () => {
  const state = orgMemoryCache().state();
  if (!state.cloned) throw new Error("Sync the memory first");
  // The recommended .obsidian folder, written once (never over the person's own).
  orgMemoryCache().writeObsidianConfig();
  // obsidian://open only opens a folder Obsidian already lists as a vault
  // (obsidian-vault.mjs): register it first when Obsidian is closed, else
  // open its vault chooser and let the page say what to pick.
  return openFolderInObsidian({
    folder: state.vault,
    appData: app.getPath("appData"),
    installed: () => Boolean(app.getApplicationNameForProtocol("obsidian://")),
    openUrl: (url) => shell.openExternal(url),
  });
}));
ipcMain.handle("org-memory:show-folder", desktopUiOnly("org-memory:show-folder", async () => {
  const state = orgMemoryCache().state();
  if (!state.cloned) return false;
  return (await shell.openPath(state.vault)) === "";
}));

// Settings > Appearance > App icon. The page draws every icon through the
// system template and sends PNGs; nothing here reads a file the page names.
// The language the person last chose, on the local page or on the
// organization server's page drawn from this bundle (desktop-language.mjs).
// Read once per page with sendSync, so the first render already speaks it;
// any other page gets null and keeps its own storage.
ipcMain.on("desktop-language:get", (event) => {
  let language = null;
  try {
    if (isDesktopUiSender(event)) language = readDesktopLanguage(app.getPath("userData"));
  } catch {
    language = null;
  }
  event.returnValue = language;
});
ipcMain.handle("desktop-language:set", desktopUiOnly("desktop-language:set", (_event, language) =>
  writeDesktopLanguage(app.getPath("userData"), language)));
// Hardware acceleration (next launch) and the spell checker (now, where the
// platform lets it change live), from Settings > Appearance > Desktop.
ipcMain.on("desktop-shell-preferences:get", (event) => {
  let value = null;
  try {
    if (isDesktopUiSender(event)) value = readShellPreferences(app.getPath("userData"));
  } catch {
    value = null;
  }
  event.returnValue = value;
});
ipcMain.handle("desktop-shell-preferences:set", desktopUiOnly("desktop-shell-preferences:set", (_event, patch) => {
  const saved = writeShellPreferences(app.getPath("userData"), patch);
  if (saved) {
    try { session.defaultSession.setSpellCheckerEnabled(saved.spellcheck); } catch { /* no spell checker here */ }
    if (patch && ("botHotkeys" in patch || "botHotkeyModifier" in patch)) applyBotHotkeyConfig();
    if (patch && "usageInMenuBar" in patch) applyUsageTray();
  }
  return saved;
}));
// The usage icon of the menu bar (macOS) or of the notification area
// (Windows), #5407: Settings > Appearance turns it on or off; the figures are
// the page's own (the account on screen), never computed here.
const usageTray = createUsageTray({
  Tray,
  nativeImage,
  platform: process.platform,
  appName: DISPLAY_NAME,
  onClick: tray => quickBar.click(tray),
  requestFigures: () => mainPage()?.send("usage-tray:refresh"),
  displayScale: () => screen.getPrimaryDisplay().scaleFactor,
  log: (line) => slog(line),
});
function applyUsageTray() {
  // an automated launch (smoke test, bench) never puts an icon on the machine
  if (process.env.SAGAX_SMOKE_TEST === "1" || PERF_BENCH) return;
  let on = true;
  try {
    on = readShellPreferences(app.getPath("userData")).usageInMenuBar !== false;
  } catch {
    on = true;
  }
  usageTray.setEnabled(on);
  if (process.platform === "darwin") refreshApplicationMenu();
}
/** The icon's click: the window comes forward on the pill's accounts detail
 * (M-20261126-104), never Settings > Usage. */
function openUsageDetail() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    // no window left (closed for real): a new one, then the detail once it loaded
    openWindowForLink?.();
    const opened = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null;
    opened?.once("did-finish-load", () => mainPage()?.send("app:open-usage-detail"));
    return;
  }
  focusShell();
  mainPage()?.send("app:open-usage-detail");
}
ipcMain.on("usage-tray:update", (event, values) => {
  // only the page the person sees speaks for the icon
  if (!isDesktopUiSender(event) || event.sender !== mainPage()) return;
  usageTray.update(values);
});
ipcMain.handle("app-icon:get", desktopUiOnly("app-icon:get", () => {
  const saved = savedAppIcon();
  return { platform: process.platform, id: saved?.id ?? null, updatedAt: saved?.updatedAt ?? null };
}));
ipcMain.handle("app-icon:set", desktopUiOnly("app-icon:set", (_event, request) => {
  const parsed = parseAppIconRequest(request);
  const saved = appIconStore().save(parsed, { ico: process.platform === "win32" });
  showAppIcon(saved);
  return { platform: process.platform, id: saved?.id ?? null, updatedAt: saved?.updatedAt ?? null };
}));
// Install an app on this computer: a macOS launcher (#6601, electron/app-launchers.mjs), a Windows Start menu shortcut (#6604, electron/windows-shortcuts.mjs), a Linux .desktop entry (#6605, electron/linux-app-launchers.mjs).
if (process.platform === "darwin") registerAppLauncherIpc({ ipcMain, guard: localOnly, showMain: revealForLink, launchers: createAppLaunchers({ dir: appLauncherDirectory(), iconPngs: () => [512, 1024].map((size) => ({ size, png: nativeImage.createFromPath(APP_ICON).resize({ width: size, height: size }).toPNG() })) }) });
if (process.platform === "win32") registerAppLauncherIpc({ ipcMain, guard: localOnly, showMain: revealForLink, launchers: createWindowsAppLaunchers({ shell, appData: app.getPath("appData"), exePath: process.execPath, iconDir: path.join(app.getPath("userData"), "installed-app-icons"), appIcon: () => savedAppIcon()?.ico ?? null }) });
if (process.platform === "linux") registerAppLauncherIpc({ ipcMain, guard: localOnly, showMain: revealForLink, launchers: createLinuxAppLaunchers({ dir: linuxApplicationsDirectory(), iconDir: path.join(app.getPath("userData"), "installed-app-icons"), appIcon: () => nativeImage.createFromPath(savedAppIcon()?.png ?? APP_ICON).resize({ width: 512, height: 512 }).toPNG(), wmClass: app.getName() }) });
ipcMain.handle("app-icon:reset", desktopUiOnly("app-icon:reset", () => {
  appIconStore().clear();
  showAppIcon(null);
  return { platform: process.platform, id: null, updatedAt: null };
}));

// "Show in folder" for a bot-linked file outside its conversation's workspace.
// The file must be on this computer: a window paired to another computer's
// server is refused, because that server's paths mean nothing here. The
// organization server's page drawn from this app's bundle may ask too
// (#5018): the answer is shown, missing, invalid or failed, never the file.
ipcMain.handle("desktop:reveal-file", desktopUiOnly("desktop:reveal-file", async (_event, rawPath) => {
  if (desktopRemoteAccess) throw new Error("That file is on the computer this app is connected to");
  return revealInFolder(rawPath, { reveal: (target) => shell.showItemInFolder(target), openDirectory: (target) => shell.openPath(target), home: os.homedir() });
}));

ipcMain.handle("desktop:cited-copy", desktopUiOnly("desktop:cited-copy", async (event, rawPath, save) => {
  if (desktopRemoteAccess) return "failed";
  return citedFileCopy(rawPath, {
    home: os.homedir(),
    choose: save === true ? async (source) => {
      const parent = BrowserWindow.fromWebContents(event.sender);
      const choice = await dialog.showSaveDialog(parent ?? undefined, {
        title: source,
        message: source,
        defaultPath: await defaultSaveName(app.getPath("downloads"), source),
        properties: ["createDirectory", "showOverwriteConfirmation"],
      });
      return choice.canceled ? null : choice.filePath;
    } : undefined,
  });
}));

// A file name in a bot message, clicked: open it with this computer's default
// app. Same local-only rule as reveal.
ipcMain.handle("desktop:open-file", localOnly("desktop:open-file", async (_event, rawPath) => {
  if (desktopRemoteAccess) throw new Error("That file is on the computer this app is connected to");
  return openLocalFile(rawPath, { open: (target) => shell.openPath(target), home: os.homedir() });
}));

// Which file names a bot message mentions exist on this computer, so the chat
// links only real files.
ipcMain.handle("desktop:files-exist", localOnly("desktop:files-exist", async (_event, rawPaths) => {
  if (desktopRemoteAccess) return [];
  return localFilesExist(rawPaths, { home: os.homedir() });
}));

// The renderer owns the skin, including the Windows caption buttons it draws
// itself (titleBarStyle hidden, no native overlay). Keep syncing the window
// background so a light skin never flashes the Midnight-black cold start.
// Each account's page has its own skin: a hidden page's is kept and put on
// the window when that page comes on screen.
const pageSkins = new WeakMap();
function applyWindowSkin(win, skin) {
  if (!win || win.isDestroyed()) return;
  const { color } = skinChrome(skin);
  try { win.setBackgroundColor(color); } catch {}
  // Hibou 98 draws its own title bar; keep the lights inside it.
  const lights = trafficLightsForSkin(process.platform, skin);
  if (lights) {
    try { win.setWindowButtonPosition?.(lights); } catch {}
  }
}
function showPageSkin(page) {
  const skin = page ? pageSkins.get(page) : null;
  if (skin) try { applyWindowSkin(mainWindow, skin); } catch {}
}
ipcMain.handle("desktop:skin", (event, skin) => {
  if (!isKnownSkin(skin)) return false;
  try {
    const win = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
    if (win === mainWindow && isMainWindowPage(event.sender)) {
      pageSkins.set(event.sender, skin);
      if (event.sender !== mainPage()) return true;
    }
    applyWindowSkin(win, skin);
  } catch {}
  return true;
});

// Hibou 98: the assistant detached from the window, on its own always-on-top
// window. The main page drives it; see electron/retro-assistant-window.mjs.
const RETRO_ASSISTANT_POSITIONS = () => path.join(app.getPath("userData"), "retro-assistant-position.json");
const retroAssistantWindow = createRetroAssistantWindow({
  BrowserWindow,
  screen,
  ipcMain,
  Menu,
  // the page on screen drives it (each account has its page)
  getMainWindow: () => pageHandle(mainPage()),
  isTrustedMain: (event) => isDesktopUiSender(event),
  pageUrl: () => `${detachedPageOrigin()}/?${DETACHED_QUERY}`,
  session: detachedUiSessionIfNeeded,
  preload: path.join(__dirname, "retro-assistant-preload.cjs"),
  readPositions: () => JSON.parse(fs.readFileSync(RETRO_ASSISTANT_POSITIONS(), "utf8")),
  writePositions: (positions) => fs.writeFileSync(RETRO_ASSISTANT_POSITIONS(), JSON.stringify(positions), { mode: 0o600 }),
  log: (line) => slog(line),
});

// Floating bots: any bot put "on the desktop" from its right-click menu, one
// always-on-top window per bot. The main page is the brain and does every API
// call; see electron/floating-bot-window.mjs.
const FLOATING_BOT_POSITIONS = () => path.join(app.getPath("userData"), "floating-bot-positions.json");
const FLOATING_BOT_DISPLAY_SPOTS = () => path.join(app.getPath("userData"), "floating-bot-display-spots.json");
const floatingBotWindows = createFloatingBotWindows({
  whenReady: () => app.whenReady(),
  // development: the page comes from Vite, which may not answer yet at launch
  ...(app.isPackaged ? {} : { waitForPage: (url) => waitForFloatingPage(url) }),
  BrowserWindow,
  screen,
  ipcMain,
  Menu,
  // the page on screen drives it (each account has its page)
  getMainWindow: () => pageHandle(mainPage()),
  isTrustedMain: (event) => isDesktopUiSender(event),
  pageUrl: () => `${detachedPageOrigin()}/?${FLOATING_QUERY}`,
  session: detachedUiSessionIfNeeded,
  preload: path.join(__dirname, "floating-bot-preload.cjs"),
  readPositions: () => JSON.parse(fs.readFileSync(FLOATING_BOT_POSITIONS(), "utf8")),
  writePositions: (positions) => fs.writeFileSync(FLOATING_BOT_POSITIONS(), JSON.stringify(positions), { mode: 0o600 }),
  readDisplaySpots: () => JSON.parse(fs.readFileSync(FLOATING_BOT_DISPLAY_SPOTS(), "utf8")),
  writeDisplaySpots: (spots) => fs.writeFileSync(FLOATING_BOT_DISPLAY_SPOTS(), JSON.stringify(spots), { mode: 0o600 }),
  focusMain: () => {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
    if (!win) return;
    bringMainWindowForward(win);
  },
  log: (line) => {
    slog(line);
    // in development the floating windows' troubles show in the terminal too
    if (!app.isPackaged) console.log(`[floating-bots] ${line}`);
  },
});

// The Data window (experimental): a bot's Data results in a window of their
// own, one per bot, on the asking page's /data-window route. See
// electron/data-window.mjs. Main asks the page's own server whether the
// experimental switch is on before it opens anything.
const dataWindows = createDataWindows({
  BrowserWindow,
  ipcMain,
  // the page on screen drives it (each account has its page)
  getMainWindow: () => pageHandle(mainPage()),
  isTrustedMain: (event) => isDesktopUiSender(event),
  // The person's own session cookie, like the org memory call: never the
  // HTTP cache (the answer must be the server's state now), and a refusal or
  // a page that is not the config is an error the page reports as such,
  // never as "the switch is off" (data-window.mjs).
  featureEnabled: async (origin) => {
    // main's own calls never go through the bundled-UI handler (bundled-ui.cjs)
    const response = await session.defaultSession.fetch(`${origin}/api/config`, {
      credentials: "include",
      cache: "no-store",
      redirect: "error",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
      bypassCustomProtocolHandlers: true,
    });
    if (!response.ok) throw new Error(`the server answered ${response.status}`);
    const status = await response.json().catch(() => null);
    if (!status || typeof status !== "object" || !status.features || typeof status.features !== "object") {
      throw new Error("the server's answer has no features");
    }
    return status.features.dataWindow === true;
  },
  openExternal: (url) => {
    try {
      void shell.openExternal(externalOpenUrl(url)).catch(() => {});
    } catch {
      // not a web link, or one with embedded credentials: never opened
    }
  },
  icon: () => currentWindowIcon(),
  log: (line) => slog(line),
});

// A popped-out artifact in a window of its own, outside the app's frame
// (#1140), one per artifact, on the asking page's /artifact-window route. See
// electron/artifact-window.mjs.
const artifactWindows = createArtifactWindows({
  BrowserWindow,
  ipcMain,
  // the page on screen drives it (each account has its page)
  getMainWindow: () => pageHandle(mainPage()),
  isTrustedMain: (event) => isDesktopUiSender(event),
  // narrow preload: always-on-top (#2046), OS fullscreen (#2043), fit (#2051)
  preload: path.join(__dirname, "artifact-window-preload.cjs"),
  openExternal: (url) => {
    try {
      void shell.openExternal(externalOpenUrl(url)).catch(() => {});
    } catch {
      // not a web link, or one with embedded credentials: never opened
    }
  },
  icon: () => currentWindowIcon(),
  log: (line) => slog(line),
  screen,
  // a claude.ai artifact opens in its own persistent session (persist:claude-ai)
  session,
  // each artifact's window keeps its place (artifact-windows.json in the app's data)
  boundsStore: {
    read: () => {
      try {
        return JSON.parse(fs.readFileSync(path.join(app.getPath("userData"), "artifact-windows.json"), "utf8"));
      } catch {
        return null;
      }
    },
    write: (value) => {
      const file = path.join(app.getPath("userData"), "artifact-windows.json");
      const temporary = `${file}.${process.pid}.tmp`;
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(temporary, JSON.stringify(value), { mode: 0o600 });
        fs.renameSync(temporary, file);
      } catch (error) {
        try {
          fs.rmSync(temporary, { force: true });
        } catch {}
        throw error;
      }
    },
  },
  // the Window menu names the open ones
  onChange: () => refreshApplicationMenu(),
});
artifactWindowsMenu = artifactWindows;

// The desktop mascot's call hotkey (Control+Option+Space by default): the
// brain (the main page) asks for it while the setting is on and a mascot is
// shown; a press goes back to it. Let go when every mascot is hidden, when
// the main page goes and when the app quits. See electron/mascot-hotkey.mjs.
const mascotHotkey = createMascotHotkey({
  globalShortcut,
  probe: createModifierProbe(),
  notify: (kind) => {
    mainPage()?.send("floating-bots:hotkey", { kind });
  },
  log: (line) => slog(line),
});
// The main page supplies the roster and opens the bot selected by shortcut.
let botRoster = [];
function focusShell() {
  if (mainWindow && !mainWindow.isDestroyed()) bringMainWindowForward(mainWindow);
}
// The bar and the pick overlay are the same page, under the same preload, for the account in front.
const quickBarPage = { BrowserWindow, screen, ipcMain, page: mainPage, session: detachedUiSessionIfNeeded,
  url: () => `${detachedPageOrigin()}/?quick-bar=1`, preload: path.join(__dirname, "quick-bar-preload.cjs") };
const quickBar = createQuickBar({
  permissions: macCardOptions({ app, systemPreferences, status: osPermissionStatus, open: openPermissionPane,
    relaunch: relaunchAfterDesktopRemoteChange, icon: APP_ICON, pick: createPointing({ ...quickBarPage, desktopCapturer, systemPreferences }) }),
  nativeImage, menuChanged: () => { if (!usageTray.isShown()) refreshApplicationMenu(); },
  platform: process.platform, Menu, globalShortcut, focusMain: focusShell, ...quickBarPage,
  usage: openUsageDetail, quit: () => app.quit(), log: line => slog(line),
});
function botHotkeyConfig() {
  try {
    const kept = readShellPreferences(app.getPath("userData"));
    return normalizeBotHotkeyConfig({ enabled: kept.botHotkeys, modifier: kept.botHotkeyModifier });
  } catch {
    return normalizeBotHotkeyConfig(null);
  }
}
function applyBotHotkeyConfig() {
  const config = botHotkeyConfig();
  botHotkeys.dispose();
  if (process.platform === "darwin") botHotkeys.sync(botRoster.length, config.enabled);
  quickBar.syncKey(config.enabled);
  applyCaptureHotkey(config);
}
// The bots' chord with 0: one picture of the screen under the pointer, put
// in the open bot's composer by the page, never sent by itself
// (electron/screen-capture-hotkey.mjs). The picture goes to the main window
// only, is never logged and never written to disk here.
const captureHotkey = createCaptureHotkey({
  globalShortcut,
  onPress: () => captureScreenToBot(),
  log: (line) => slog(line),
});
function applyCaptureHotkey(config = botHotkeyConfig()) {
  captureHotkey.sync(captureAccelerator(process.platform, config.modifier), config.enabled);
}
const captureScreenToBot = createScreenCaptureToBot({
  getWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
  getPage: () => mainPage(),
  screen,
  desktopCapturer,
  systemPreferences,
  platform: process.platform,
  slog: (line) => slog(line),
});
const botHotkeys = createBotHotkeys({
  globalShortcut,
  slotFor: (slot) => slotAccelerator(slot, process.platform, botHotkeyConfig().modifier),
  onSlot: (slot) => {
    const bot = botRoster[slot - 1];
    if (!bot) return;
    focusShell();
    mainPage()?.send("desktop:open-bot", { botId: bot.id });
  },
  log: (line) => slog(line),
});
function clearBotRoster() {
  botRoster = [];
  quickBar.sync(null);
  botHotkeys.sync(0);
}
/** This app's own UI on any account's page, on screen or hidden: Personal's
 * page, or an organization server's page drawn from this app's bundle, its
 * top frame on its own origin. */
function fromOwnUiPage(event) {
  if (!isMainWindowPage(event.sender) || event.senderFrame !== event.sender.mainFrame) return false;
  const own = pageContexts?.originOf(event.sender) ?? null;
  if (!own || (own !== rendererOrigin() && !bundledOriginsNow.includes(own))) return false;
  try { return new URL(event.senderFrame.url).origin === own; } catch { return false; }
}
// Each account's page keeps its own bot list; the shortcuts follow the one on screen.
const pageRosters = new WeakMap();
function applyBotRoster(value, quick) {
  botRoster = normalizeRoster(value);
  if (process.platform !== "darwin") return;
  const { enabled } = botHotkeyConfig();
  quickBar.sync(quick, enabled);
  botHotkeys.sync(botRoster.length, enabled);
}
function showPageRoster(page) {
  const kept = page ? pageRosters.get(page) : null;
  if (kept) applyBotRoster(kept.value, kept.quick);
  else applyBotRoster([]);
}
ipcMain.on("desktop:bot-roster", (event, value, quick) => {
  if (!isDesktopUiSender(event) && !fromOwnUiPage(event)) return;
  const sender = BrowserWindow.fromWebContents(event.sender);
  if (!sender || sender !== mainWindow || sender.isDestroyed()) return;
  if (isMainWindowPage(event.sender)) pageRosters.set(event.sender, { value, quick });
  if (event.sender !== mainPage()) return;
  applyBotRoster(value, quick);
});

ipcMain.handle("floating-bots:hotkey", (event, config) => {
  if (!isDesktopUiSender(event)) return null;
  return mascotHotkey.configure(config);
});

// Caption controls for the overlay-less frameless window. The renderer's
// buttons are the only way to act on the window, so the channels stay
// open; they act only on the sender's own window, so a remote server's page
// has them too (port of upstream).
for (const [channel, act] of [
  ["window:minimize", (win) => win.minimize()],
  ["window:toggle-maximize", (win) => (win.isMaximized() ? win.unmaximize() : win.maximize())],
  ["window:close", (win) => win.close()],
]) {
  ipcMain.handle(channel, (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
    if (!win || win.isDestroyed()) return false;
    act(win);
    return true;
  });
}
ipcMain.handle("window:state", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
  return { maximized: Boolean(win && !win.isDestroyed() && win.isMaximized()) };
});
// OS fullscreen of the sender's own window (#2043): page and artifact
// windows call these; the label follows enter/leave-full-screen.
ipcMain.handle("window:set-fullscreen", (event, on) => {
  const win = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
  return setWindowFullScreen(win, on === true);
});
ipcMain.handle("window:fullscreen-state", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
  return windowFullScreenState(win);
});

ipcMain.handle("desktop:open-external", desktopUiOnly("desktop:open-external", async (_event, rawUrl) => {
  await shell.openExternal(externalWebUrl(rawUrl));
  return true;
}));
// A Connect card's button: grok.com or claude.ai only (app-permissions.mjs).
ipcMain.handle("desktop:open-connector-setup", desktopUiOnly("desktop:open-connector-setup", async (_event, rawUrl) => {
  await shell.openExternal(connectorSetupUrl(rawUrl));
  return true;
}));

// The Boat VNC viewer must be a top-level page for its token exchange. A
// sandboxed modal BrowserWindow satisfies that requirement while keeping the
// live desktop inside Sagax instead of sending the person to a browser.
ipcMain.handle("desktop-viewer:open", localOnly("desktop-viewer:open", (event, rawUrl, title, contextId, lease) => {
  const owner = BrowserWindow.fromWebContents(event.sender);
  // The page that asked (an account's view or the window's own page) hears the viewer's state.
  return openDesktopViewer(owner, rawUrl, title, contextId, lease, event.sender);
}));

// Two Local VM desktops share the existing app BrowserWindow. The renderer
// supplies only layout and intent; URL validation, sandboxing, session
// isolation and the one-interactive-pane invariant stay in the main process.
ipcMain.handle("desktop-workspace:open", localOnly("desktop-workspace:open", (event, input) =>
  desktopWorkspaceForEvent(event, true).open(input),
));
ipcMain.handle("desktop-workspace:layout", localOnly("desktop-workspace:layout", (event, items) => {
  const manager = desktopWorkspaceForEvent(event);
  if (!manager) return false;
  return manager.layout(items);
}));
ipcMain.handle("desktop-workspace:set-interactive", localOnly("desktop-workspace:set-interactive", (event, contextId) => {
  const manager = desktopWorkspaceForEvent(event);
  if (!manager) return contextId == null;
  return manager.setInteractive(contextId);
}));
ipcMain.handle("desktop-workspace:close", localOnly("desktop-workspace:close", (event, contextId) => {
  const manager = desktopWorkspaceForEvent(event);
  if (!manager) return true;
  return manager.close(contextId);
}));

// A delayed reply may close only the same viewer lease.
ipcMain.handle("desktop-viewer:close", localOnly("desktop-viewer:close", (event, contextId, leaseId) => {
  const scoped = Object.prototype.toString.call(contextId) === "[object String]" ? contextId : null;
  if (event.sender !== desktopViewerOwner || scoped !== desktopViewerContext.contextId || leaseId !== desktopViewerContext.lease?.id) return false;
  if (desktopViewerWindow && !desktopViewerWindow.isDestroyed()) desktopViewerWindow.destroy();
  return true;
}));

// Lets a (re)mounted panel seed viewer-open state instead of defaulting to false.
ipcMain.handle("desktop-viewer:state-now", localOnly("desktop-viewer:state-now", (event) => ({
  open: Boolean(desktopViewerWindow && !desktopViewerWindow.isDestroyed()),
  contextId: desktopViewerContext.contextId,
  lease: event.sender === desktopViewerOwner ? desktopViewerContext.lease : undefined,
})));

// The session's permission handlers (app-permissions.mjs), set once the app
// is ready. perm:status asks them, so `pageMic` is the very rule that decides
// a page's microphone request: a blocked Live call then says whether this app
// refused the page (a web browser can make the call) or the computer did.
let appPermissions = null;
ipcMain.handle("perm:status", (event) => ({
  mic:
    nativeActions.appleMediaPermissions
      ? systemPreferences.getMediaAccessStatus?.("microphone") ?? "unknown"
      : "unsupported",
  pageMic: appPermissions?.pageMicrophone(event) ?? "refused",
  // Read only (no prompt): lets the Computer card and window say Screen
  // Recording is missing instead of a vague "unavailable".
  screen: process.platform === "darwin" ? systemPreferences.getMediaAccessStatus?.("screen") ?? "unknown" : "unsupported",
  // This computer's name, so the card applies that reason only to the row
  // that stands for this computer (the bridge registers the same host name).
  host: os.hostname(),
}));
ipcMain.handle("perm:request-mic", localOnly("perm:request-mic", async () => {
  if (!nativeActions.appleMediaPermissions) return false;
  try {
    return await systemPreferences.askForMediaAccess("microphone");
  } catch {
    return false;
  }
}));

// macOS never re-prompts a denied permission — the only path is System
// Settings; deep-link straight to the right privacy pane.
// desktopUiOnly: opening a Settings pane is the same on the bundled page.
ipcMain.handle("perm:open-settings", desktopUiOnly("perm:open-settings", (_event, pane) => {
  if (!nativeActions.applePrivacySettings) return false;
  const panes = {
    mic: "Privacy_Microphone",
    screen: "Privacy_ScreenCapture",
    speech: "Privacy_SpeechRecognition",
    accessibility: "Privacy_Accessibility",
    fullDisk: "Privacy_AllFiles",
    automation: "Privacy_Automation",
  };
  // own-property lookup only — a renderer-supplied "__proto__"/"constructor"
  // would otherwise resolve up the prototype chain to a truthy object
  const anchor = Object.hasOwn(panes, pane) ? panes[pane] : "Privacy";
  return shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${anchor}`);
}));

// #2614: every missing OS permission has one button that grants it
// (os-permissions.mjs decides which). perm:all reads every status of this
// platform with the action behind its button; perm:act runs it. The renderer
// never passes a URL: main recomputes the action from the live status.
const permissionsRun = { asked: new Set(), opened: new Set(), startedAt: Date.now() };
const SCREEN_RELAUNCH_FILE = () => path.join(app.getPath("userData"), "screen-permission-relaunch.json");

/** Sagax was relaunched for Screen Recording by an earlier run and macOS
 * still refuses it: the entry is stale. Granted clears the mark. */
function screenRelaunchedStillRefused(status, captureFailed = false) {
  const file = SCREEN_RELAUNCH_FILE();
  if (status === "granted" && !captureFailed) {
    fs.rmSync(file, { force: true });
    return false;
  }
  try {
    const mark = JSON.parse(fs.readFileSync(file, "utf8"));
    return typeof mark?.at === "number" && mark.at < permissionsRun.startedAt;
  } catch {
    return false;
  }
}

function osPermissionStatus(id) {
  try {
    if (id === "microphone") return normalizePermissionStatus(systemPreferences.getMediaAccessStatus?.("microphone"));
    if (id === "screen") return normalizePermissionStatus(systemPreferences.getMediaAccessStatus?.("screen"));
    if (id === "accessibility") return normalizePermissionStatus(systemPreferences.isTrustedAccessibilityClient?.(false));
    if (id === "notifications") return normalizePermissionStatus(desktopAttention.deliveryStatus().state);
  } catch { /* unreadable: unknown */ }
  return "unknown";
}

function osPermissionView(id, context = {}) {
  const status = osPermissionStatus(id);
  const run = {
    asked: permissionsRun.asked.has(id),
    openedSettings: permissionsRun.opened.has(id),
    relaunched: id === "screen" ? screenRelaunchedStillRefused(status, context?.captureFailed === true) : false,
    captureFailed: id === "screen" && context?.captureFailed === true,
  };
  return { id, status, action: permissionAction(id, process.platform, status, run) };
}

/** This app's bundle id from its Info.plist (tccutil resets one app only). */
function macBundleId() {
  try {
    const plist = fs.readFileSync(path.resolve(process.execPath, "../../Info.plist"), "utf8");
    return /<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1] ?? null;
  } catch {
    return null;
  }
}

async function openPermissionPane(id, url) {
  if (!isPermissionSettingsUrl(url)) return false;
  permissionsRun.opened.add(id);
  await shell.openExternal(url);
  return true;
}

async function promptOsPermission(id, text) {
  permissionsRun.asked.add(id);
  if (id === "microphone") return systemPreferences.askForMediaAccess("microphone").catch(() => false);
  // The first real in-process capture is what makes macOS ask (see above).
  if (id === "screen") return desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1, height: 1 } }).then(() => true, () => false);
  // A first notification is what makes the OS ask (macOS) or list Sagax (Windows).
  if (id === "notifications") {
    await desktopAttention.test({
      title: typeof text?.title === "string" ? text.title : "Sagax",
      body: typeof text?.body === "string" ? text.body : "",
    });
    return true;
  }
  return false;
}

ipcMain.handle("perm:all", desktopUiOnly("perm:all", (_event, context) => ({
  platform: process.platform,
  permissions: permissionsFor(process.platform).map((entry) => osPermissionView(entry.id, context)),
})));

ipcMain.handle("perm:act", desktopUiOnly("perm:act", async (_event, id, options) => {
  if (typeof id !== "string" || !permissionsFor(process.platform).some((entry) => entry.id === id)) return null;
  const view = osPermissionView(id, options);
  const action = options?.secondary === true && view.action.secondary ? view.action.secondary : view.action;
  if (action.kind === "prompt") await promptOsPermission(id, options?.notification);
  else if (action.kind === "settings") await openPermissionPane(id, action.url);
  else if (action.kind === "relaunch") {
    if (id === "screen") fs.writeFileSync(SCREEN_RELAUNCH_FILE(), JSON.stringify({ at: Date.now() }), { mode: 0o600 });
    relaunchAfterDesktopRemoteChange();
    return { ...view, done: "relaunch" };
  } else if (action.kind === "reset" && id === "screen") {
    // A stale entry (the app's signature changed with an update while the
    // switch still looks on): forget it, ask again, reopen the pane.
    const bundleId = macBundleId();
    if (bundleId) await new Promise((resolve) => execFile("/usr/bin/tccutil", ["reset", "ScreenCapture", bundleId], () => resolve()));
    fs.rmSync(SCREEN_RELAUNCH_FILE(), { force: true });
    await promptOsPermission(id);
    await openPermissionPane(id, action.url);
  }
  return { ...osPermissionView(id, options), done: action.kind };
}));

ipcMain.handle("desktop:relaunch", localOnly("desktop:relaunch", (event) => {
  requireMainWindowSender(event);
  relaunchAfterDesktopRemoteChange();
  return true;
}));

ipcMain.handle("speech:start", localOnly("speech:start", (event, options) => {
  // The page that asked hears the words: an account's view or the window's own page.
  const page = event.sender;
  const win = BrowserWindow.fromWebContents(page) ? { webContents: page, isDestroyed: () => page.isDestroyed() } : null;
  if (!win) return;
  if (!nativeActions.appleSpeech) {
    win.webContents.send("speech:end", { code: 2, reason: "unsupported-platform" });
    return;
  }
  startSpeech(win, options);
}));
ipcMain.handle("speech:stop", localOnly("speech:stop", () => {
  if (nativeActions.appleSpeech) stopSpeech();
}));
ipcMain.handle("speech:finish", localOnly("speech:finish", () => {
  if (nativeActions.appleSpeech) finishSpeech();
}));

// ── companion sidecar ──────────────────────────────────────────────────
// The renderer gets these five and nothing else: it can turn the companion
// on and off, look at it, open or cancel a pairing window, and remove a
// device. It cannot reach the sidecar's control port itself.
ipcMain.handle("companion:state", localOnly("companion:state", () => desktopCompanionState()));
/** An enrolled organisation can turn remote access off. That refuses turning
 * the companion on and opening new pairings; it adds no prompt, and phones
 * that are already paired keep working until someone revokes them. */
function managedRemoteAccessRefusal() {
  const policy = managedDesktop?.policy?.();
  return policy?.remoteAccess === false ? `${policy.organizationName} does not allow remote access to this computer.` : null;
}
ipcMain.handle("companion:start", localOnly("companion:start", () => startDesktopCompanion()));
ipcMain.handle("companion:stop", localOnly("companion:stop", () => stopDesktopCompanion()));
ipcMain.handle("companion:keep-awake", localOnly("companion:keep-awake", async (_event, enabled) => {
  rememberCompanionKeepAwake(Boolean(enabled));
  return desktopCompanionState();
}));
// ── keep awake for routines ────────────────────────────────────────────
// The Automations page shows the hold and owns the toggle; the decision
// itself stays in the main process with the power assertion.
ipcMain.handle("routines:wake-state", localOnly("routines:wake-state", () => routineWake.poll()));
ipcMain.handle("routines:keep-awake", localOnly("routines:keep-awake", async (_event, enabled) => {
  rememberRoutineWake(app.getPath("userData"), Boolean(enabled));
  return routineWake.poll();
}));
// Each direct way in is the person's own switch: Same Wi-Fi (`wifi`) or the private network
// (`tailscale`). It changes a running sidecar in place, so a choice holds without a restart.
ipcMain.handle("companion:route", localOnly("companion:route", (_event, route, on) =>
  companionSetRoute(String(route ?? ""), on === true).then(decorateDesktopCompanionState),
));
ipcMain.handle("companion:refresh-tailscale", localOnly("companion:refresh-tailscale", () => refreshDesktopCompanionTailscale()));
ipcMain.handle("companion:pairing", localOnly("companion:pairing", (_event, open, expectedToken) => {
  const refusal = open ? managedRemoteAccessRefusal() : null;
  if (refusal) throw new Error(refusal);
  return companionPairing(Boolean(open), expectedToken).then(decorateDesktopCompanionState);
}));
ipcMain.handle("companion:cloud-desktop", localOnly("companion:cloud-desktop", (_event, deviceId, allowed) =>
  companionCloudDesktopAccess(deviceId, Boolean(allowed)).then(() => desktopCompanionState()),
));
ipcMain.handle("companion:browser-control", localOnly("companion:browser-control", (_event, deviceId, allowed) =>
  companionBrowserControlAccess(deviceId, Boolean(allowed)).then(() => desktopCompanionState()),
));
ipcMain.handle("companion:revoke", localOnly("companion:revoke", (_event, deviceId) =>
  companionRevoke(deviceId).then(() => desktopCompanionState()),
));

function publicDesktopRemoteState() {
  return desktopRemoteAccess
    ? {
        active: true,
        endpoint: desktopRemoteAccess.endpoint,
        serverName: desktopRemoteAccess.serverName,
        deviceId: desktopRemoteAccess.deviceId,
      }
    : { active: false };
}

function requireMainWindowSender(event) {
  const sender = BrowserWindow.fromWebContents(event.sender);
  if (!sender || sender !== mainWindow || sender.isDestroyed() || event.sender !== mainPage() ||
      !event.senderFrame || event.senderFrame !== event.sender.mainFrame) {
    throw new Error("The desktop client window is unavailable");
  }
}

function relaunchAfterDesktopRemoteChange() {
  if (desktopShutdownStarted) return;
  desktopShutdownStarted = true;
  const timer = setTimeout(() => {
    // Electron's default uses its original native argv, not the JS array
    // from which we consumed the one-shot organisation action.
    app.relaunch({ args: process.argv.slice(1) });
    app.quit();
  }, 250);
  timer.unref?.();
}

ipcMain.handle("desktop-remote:state", () => publicDesktopRemoteState());
ipcMain.handle("desktop-remote:pair", localOnly("desktop-remote:pair", async (event, endpoint, code) => {
  requireMainWindowSender(event);
  const access = await pairDesktopCompanion({
    endpoint,
    code,
    deviceName: `${installationDisplayName()} desktop`,
  });
  await updateSecureCredentialDocument((credentials) => withoutOrganizationRestartIntent(withDesktopCompanionAccess(credentials, access)));
  desktopRemoteAccess = access;
  relaunchAfterDesktopRemoteChange();
  return publicDesktopRemoteState();
}));
ipcMain.handle("desktop-remote:disconnect", localOnly("desktop-remote:disconnect", async (event) => {
  requireMainWindowSender(event);
  await updateSecureCredentialDocument(withoutDesktopCompanionAccess);
  desktopRemoteAccess = null;
  relaunchAfterDesktopRemoteChange();
  return { active: false };
}));

// Auth and connector credentials never cross this boundary. Every handler
// returns the same deliberately tiny, secret-free public account state.
ipcMain.handle("companion-account:state", localOnly("companion-account:state", () => ensureCompanionAccountService().state()));
ipcMain.handle("companion-account:request-code", localOnly("companion-account:request-code", (_event, email) =>
  ensureCompanionAccountService().requestCode(email),
));
ipcMain.handle("companion-account:verify-code", localOnly("companion-account:verify-code", (_event, email, code) =>
  ensureCompanionAccountService().verifyCode(email, code),
));
ipcMain.handle("companion-account:retry", localOnly("companion-account:retry", () => ensureCompanionAccountService().retry()));
ipcMain.handle("companion-account:sign-out", localOnly("companion-account:sign-out", () => ensureCompanionAccountService().signOut()));

const workspaceOnly = (handler) => (event, ...args) => {
  if (!workspaceSenderAllowed(event, mainPage(), environmentsState, rendererOrigin())) throw new Error("These controls are only available in the main desktop window");
  return handler(event, ...args);
};
const localWorkspaceOnly = (channel, handler) => localOnly(channel, workspaceOnly(handler));

ipcMain.handle("organization:settings-opened", localWorkspaceOnly("organization:settings-opened", () => organizationEntry.settingsOpened()));
ipcMain.handle("organization:state", localWorkspaceOnly("organization:state", () => ensureManagedDesktop().state()));
ipcMain.handle("organization:begin", localWorkspaceOnly("organization:begin", (_event, input) => ensureManagedDesktop().begin(input)));
// Reopens only the pending attempt's own sign-in page: no renderer input.
ipcMain.handle("organization:reopen", localWorkspaceOnly("organization:reopen", () => ensureManagedDesktop().reopen()));
ipcMain.handle("organization:cancel", localWorkspaceOnly("organization:cancel", () => ensureManagedDesktop().cancelEnrollment()));
ipcMain.handle("organization:refresh", localWorkspaceOnly("organization:refresh", () => ensureManagedDesktop().refresh()));
ipcMain.handle("organization:disconnect", localWorkspaceOnly("organization:disconnect", () => {
  // Signing out of the organization takes the memory cache with it.
  void orgMemoryCache().erase().catch(() => {});
  companyBackupConfigurationRevision++;
  companyBackupController?.abort(); preparedCompanyRestore = null;
  const client = ensureManagedDesktop();
  // Disconnecting pauses the daily schedule instead of deleting it, so
  // reconnecting the same organisation as the same person resumes it. Turning
  // daily backups off in Settings → Backups is what ends it.
  return client.disconnect();
}));
ipcMain.on("company-backups:client-state", receiveCompanyBackupClientState);
ipcMain.handle("company-backups:configure-schedule", localWorkspaceOnly("company-backups:configure-schedule", async (_event, input) => {
  ensureManagedDesktop();
  const revision = ++companyBackupConfigurationRevision;
  if (input?.enabled === true) {
    const scope = companyBackupScope(), proc = serverProc;
    if (!scope || companyBackupController || preparedCompanyRestore || companyRestoreCommitting) throw companyBackupDeferred();
    const status = await localBackupStatus(proc), current = companyBackupScope();
    if (revision !== companyBackupConfigurationRevision || status.busy || status.pendingRestore || !current || scope.key !== current.key || scope.generation !== current.generation ||
        companyBackupController || preparedCompanyRestore || companyRestoreCommitting) throw companyBackupDeferred();
  }
  await companyBackupSchedule.configure(input);
  return { ...companyBackupState, schedule: companyBackupSchedule.state() };
}));
ipcMain.handle("company-backups:state", localWorkspaceOnly("company-backups:state", async () => {
  const status = await localBackupStatus(serverProc);
  return { ...companyBackupState, pendingRestore: status.pendingRestore };
}));
ipcMain.handle("company-backups:list", localWorkspaceOnly("company-backups:list", () => ensureManagedDesktop().requestBackup("/api/desktop/backups")));
ipcMain.handle("company-backups:create", localWorkspaceOnly("company-backups:create", (_event, input) => runCompanyBackup("backup", input)));
ipcMain.handle("company-backups:preview", localWorkspaceOnly("company-backups:preview", (_event, input) => runCompanyBackup("restore", input)));
ipcMain.handle("company-backups:cancel", localWorkspaceOnly("company-backups:cancel", () => { companyBackupController?.abort(); }));
ipcMain.handle("company-backups:delete", localWorkspaceOnly("company-backups:delete", (_event, input) => {
  if (companyBackupController || input?.confirmation !== "DELETE" || !/^[a-f0-9-]{36}$/.test(input?.id)) throw new Error("Confirm the exact backup to delete when no transfer is running.");
  return ensureManagedDesktop().requestBackup(`/api/desktop/backups/${input.id}`, { method: "DELETE" });
}));
ipcMain.handle("company-backups:restore", localWorkspaceOnly("company-backups:restore", async (_event, input) => {
  const client = ensureManagedDesktop(), connection = client.connection();
  if (companyBackupController || companyRestoreCommitting || !preparedCompanyRestore || preparedCompanyRestore.id !== input?.id || input?.confirmation !== "REPLACE" ||
      !connection || client.state().status !== "connected" || !client.state().cloudBackups || connection.expiresAt <= Date.now() ||
      preparedCompanyRestore.proc !== serverProc || preparedCompanyRestore.deviceId !== connection.deviceId) throw new Error("Preview this backup again and type REPLACE to confirm.");
  // Consume the preview before yielding; duplicate IPC cannot commit it twice.
  // On an uncertain response the existing local backup status is authoritative.
  preparedCompanyRestore = null;
  companyRestoreCommitting = true;
  try {
    const response = await localBackupRequest(serverProc, "/api/workspace-backup/restore", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: input.id, confirmation: "REPLACE" }) });
    if (!response.ok) throw new Error("This installation could not be replaced. Check local backup status before trying again.");
    publishCompanyBackupState({ busy: false, pendingRestore: true });
    return await response.json();
  } finally { companyRestoreCommitting = false; }
}));


const savedWorkspace = id => {
  const env = environmentsState.environments.find(entry => entry.id === id);
  if (!env) throw new Error("This server is no longer connected");
  return env;
};
// Paired non-organization workspaces: desktop-bridge execution access (#4856).
const sharingUiOnly = (channel, handler) => localWorkspaceOnly(channel, (event, id, ...rest) => {
  if (id && savedWorkspace(id).org) throw new Error("Manage this device in Computer settings.");
  return handler(event, id, ...rest);
});
ipcMain.handle("sharing:state", sharingUiOnly("sharing:state", async (_event, id) => {
  return sharingController().state(savedWorkspace(id).id);
}));
ipcMain.handle("sharing:folder", sharingUiOnly("sharing:folder", async () => {
  const picked = await dialog.showOpenDialog(mainWindow, { title: "Choose a folder to share", properties: ["openDirectory"] });
  if (picked.canceled || !picked.filePaths[0]) return null;
  return (await validateSharedFolders([{ id: randomUUID(), path: picked.filePaths[0], write: false }]))[0];
}));
ipcMain.handle("sharing:revoke", sharingUiOnly("sharing:revoke", async (_event, id) => {
  return sharingController().revoke(savedWorkspace(id));
}));
// What that server's bots did here: the local log, never a server's claim.
ipcMain.handle("sharing:activity", sharingUiOnly("sharing:activity", async (_event, id) => {
  return sharingController().activity(savedWorkspace(id).id, 50);
}));
ipcMain.handle("sharing:save", sharingUiOnly("sharing:save", async (_event, id, input) => {
  const env = savedWorkspace(id);
  const access = input?.access === "always" || input?.access === "ask" || input?.access === "never"
    ? input.access
    : (input?.terminal === true || input?.computer === true ? "always" : (Array.isArray(input?.folders) && input.folders.length ? "ask" : "never"));
  // Desktop bridge path (#4856): no sharedComputers maintainer flag required.
  let info = { sessionId: null, environmentId: null };
  try { info = await sharingController().identity(env); } catch { /* bridge path pairs from the session cookie */ }
  const folders = await validateSharedFolders(input?.folders ?? []);
  const accessLabel = access === "always" ? "Always allow" : access === "ask" ? "Ask every time" : "Never allow";
  const detail = [
    `Server: ${env.origin}`,
    `Execution: ${accessLabel}`,
    ...folders.map(folder => `${folder.write ? "Read and write" : "Read only"}: ${folder.path}`),
    folders.length ? "Linked folders are a separate read setting from execution." : "No linked folders (bots use the desktop bridge when execution allows).",
    "Access uses the desktop bridge while this app is signed in to that server. Closing the desktop or choosing Never allow stops it.",
  ].join("\n\n");
  if (access !== "never") {
    const confirmation = await dialog.showMessageBox(mainWindow, { type: "warning", message: `Allow computer access for ${env.name}?`, detail, buttons: ["Allow access", "Cancel"], defaultId: 1, cancelId: 1 });
    if (confirmation.response !== 0) return null;
  }
  savedWorkspace(id);
  return sharingController().save(env, { folders, access, terminal: access === "always", computer: false }, info);
}));

// window.confirm() has no parent window, so window managers (notably tiling
// ones on Linux) can't center it — it lands at a default screen origin
// instead of over the app. Route renderer confirms through the main process
// so dialog.showMessageBox can anchor it to mainWindow.
// "Join a Perspicax server" (slice 8, electron/org-join.mjs). probe and stage
// answer the local page only. The others answer only the main frame of the
// active saved server, and org-join itself checks that this origin is the
// one the copy was staged for.
const orgJoin = createOrgJoin({
  fetch: (url, init) => fetch(url, init),
  parseLink: (address) => parseHostedWorkspaceLink(address),
  // Probed first (org-join.mjs): an organization server, so the desktop
  // draws its own UI there (org: true). The launch screen's Server locks the
  // app to it (server mode).
  saveEnvironment: (origin, options) => {
    requireNotServerMode();
    let next = withEnvironment(environmentsState, { origin, name: new URL(origin).host, org: true }, () => randomUUID());
    const entry = next.environments.find((candidate) => candidate.origin === origin);
    if (!entry) throw new Error("The server could not be saved.");
    next = options?.serverMode === true ? withServerMode(next, entry.id) : withActive(next, entry.id);
    persistEnvironments(next);
  },
  navigate: (url) => navigateMainWindow(url),
  confirm: async (names) => {
    const { response } = await dialog.showMessageBox({
      type: "warning",
      buttons: ["Remove", "Cancel"],
      defaultId: 1,
      cancelId: 1,
      message: names.length === 1 ? `Remove “${names[0]}” from this computer?` : `Remove ${names.length} bots from this computer?`,
      detail: `${names.join("\n")}\n\nTheir copies in the organization stay. This removes them and their conversations from this computer only.`,
    });
    return response === 0;
  },
  deleteLocalBot: async (key) => {
    const response = await fetch(`http://127.0.0.1:${SERVER_PORT}/api/bots/${encodeURIComponent(key)}`, {
      method: "DELETE", redirect: "error", credentials: "omit", signal: AbortSignal.timeout(15_000),
      headers: { [DESKTOP_MUTATION_HEADER]: desktopMutationToken ?? "" },
    }).catch(() => null);
    return Boolean(response?.ok);
  },
  postLinkedSubject: async (input) => {
    const response = await fetch(`http://127.0.0.1:${SERVER_PORT}/api/identity/linked-subjects`, {
      method: "POST", redirect: "error", credentials: "omit", signal: AbortSignal.timeout(5_000),
      headers: { "content-type": "application/json", [DESKTOP_MUTATION_HEADER]: desktopMutationToken ?? "" },
      body: JSON.stringify(input),
    }).catch(() => null);
    if (!response?.ok) slog(`org join: the linked organization account could not be recorded (${response?.status ?? "unreachable"})`);
  },
  // The launch screen's Server mode: the same "Sign in with Pulsatrix" the
  // server's /pair page starts, on the server join just saved and selected.
  signIn: async (origin) => {
    if (!mainWindow || mainWindow.isDestroyed()) throw new Error("no main window");
    await startPulsatrixSignIn(mainWindow, `${origin}${oidcSignInModule.OIDC_START_PATH}`);
  },
});
/** The origin of a call from the active saved server's main frame, or null. */
function orgJoinSender(event) {
  const active = activeEnvironment(environmentsState);
  if (!active || !workspaceSenderAllowed(event, mainPage(), environmentsState, rendererOrigin())) return null;
  try {
    const origin = new URL(event.senderFrame.url).origin;
    return origin === active.origin ? origin : null;
  } catch {
    return null;
  }
}
const orgJoinRemote = (handler) => (event, ...args) => {
  const origin = orgJoinSender(event);
  if (!origin) throw new Error("No copy was staged for this server.");
  return handler(origin, ...args);
};
ipcMain.handle("org-join:probe", localWorkspaceOnly("org-join:probe", (_event, address) => orgJoin.probe(address)));
ipcMain.handle("org-join:stage", localWorkspaceOnly("org-join:stage", (_event, input) => orgJoin.stage(input)));
ipcMain.handle("org-join:join", localWorkspaceOnly("org-join:join", (_event, input) => orgJoin.join(input)));
ipcMain.handle("org-join:staged", (event) => {
  const origin = orgJoinSender(event);
  return origin ? orgJoin.staged(origin) : null;
});
ipcMain.handle("org-join:take", (event) => {
  const origin = orgJoinSender(event);
  return origin ? orgJoin.take(origin) : null;
});
ipcMain.handle("org-join:take-preferences", (event) => {
  const origin = orgJoinSender(event);
  return origin ? orgJoin.takePreferences(origin) : null;
});
ipcMain.handle("org-join:finished", orgJoinRemote((origin, input) => orgJoin.finished(origin, input)));
ipcMain.handle("org-join:remove-local", orgJoinRemote((origin, keys) => orgJoin.removeLocal(origin, keys)));
ipcMain.handle("dialog:confirm", desktopUiOnly("dialog:confirm", workspaceOnly(async (_event, message) => {
  if (typeof message !== "string" || !message.trim() || message.length > 4096 || !mainWindow || mainWindow.isDestroyed()) return false;
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: "warning",
    message,
    buttons: ["OK", "Cancel"],
    defaultId: 1,
    cancelId: 1,
  });
  return response === 0;
})));

// Server mode: the page asks which organization server this app is locked
// to, and leaves through the same confirmation as the Server menu. This
// app's own UI only (the local page, or the bundle on that server).
ipcMain.handle("server-mode:state", desktopUiOnly("server-mode:state", workspaceOnly((event) => {
  const locked = serverModeEnvironment(environmentsState);
  // Personal's page in server mode is this computer's own space, not the
  // server's: it says so (`personal`), and stays the solo app.
  if (locked && senderIsLocal(event)) return { active: false, personal: true };
  return locked ? {
    active: true, id: locked.id, name: locked.name, origin: locked.origin,
    ...(locked.label ? { label: locked.label } : {}), ...(locked.orgName ? { orgName: locked.orgName } : {}),
  } : { active: false };
})));
// The name shown for a saved server: the person's own (`label`) and the
// organization name the server announced (`orgName`). Local to this computer.
const setServerName = (id, input) => {
  const next = withServerName(environmentsState, id, {
    ...(typeof input?.label === "string" ? { label: input.label } : {}),
    ...(typeof input?.orgName === "string" ? { orgName: input.orgName } : {}),
  });
  if (next !== environmentsState) persistEnvironments(next);
  return { ok: environmentsState.environments.some((e) => e.id === id && e.kind !== "local") };
};
ipcMain.handle("server-mode:set-name", desktopUiOnly("server-mode:set-name", workspaceOnly((_event, input) => {
  const locked = serverModeEnvironment(environmentsState);
  return locked ? setServerName(locked.id, input) : { ok: false };
})));
ipcMain.handle("server-mode:leave", desktopUiOnly("server-mode:leave", workspaceOnly(() => leaveServerMode())));
// An organization server's page opens Personal (its account menu): a switch,
// never a sign-out. The page names no destination; this app's own UI on
// screen only.
ipcMain.handle("accounts:open-personal", desktopUiOnly("accounts:open-personal", workspaceOnly(async () => {
  await workspaceMenuAction(() => switchEnvironment(LOCAL_ID));
})));
// The model picker opened: probe this computer's loopback model servers now
// (a server started after launch shows up) and publish the ids. Nothing
// comes back to the page: it reloads the server's catalog afterwards.
ipcMain.handle("server-mode:refresh-local-models", desktopUiOnly("server-mode:refresh-local-models", workspaceOnly(async () => {
  if (!serverModeEnvironment(environmentsState)) return { refreshed: false };
  await desktopBridge().refreshLocalModels();
  return { refreshed: true };
})));
// The preload asks once per page whether it is this app's bundle drawn on
// the active organization server (bundled-ui.cjs): only then does it expose
// the desktop-UI parts of the bridge. The main window's top frame only.
ipcMain.on("workspace:bundled-ui", (event) => {
  let bundled = false;
  try {
    // Any account's page of the main window, its top frame, on its own
    // organization server's origin: a page opened hidden (prepared for a
    // switch) gets its bridge too, and main still answers the desktop-UI
    // channels for the page on screen only (desktopUiOnly).
    const own = isMainWindowPage(event.sender) ? pageContexts?.originOf(event.sender) : null;
    bundled = Boolean(own && bundledOriginsNow.includes(own) && event.senderFrame === event.sender.mainFrame &&
      new URL(event.senderFrame.url).origin === own);
  } catch {
    bundled = false;
  }
  event.returnValue = bundled || (personalUpdaterPage(event) ? "updater" : false);
});

ipcMain.handle("environments:state", localWorkspaceOnly("environments:state", (event) => ({
  localOrigin: rendererOrigin(),
  remote: !senderIsLocal(event),
  packaged: app.isPackaged,
  activeId: environmentsState.activeId,
  environments: environmentsState.environments,
})));
ipcMain.handle("environments:switch", localWorkspaceOnly("environments:switch", (_event, id) => switchEnvironment(typeof id === "string" ? id : LOCAL_ID)));
ipcMain.handle("environments:set-name", localWorkspaceOnly("environments:set-name", (_event, id, input) => setServerName(typeof id === "string" ? id : "", input)));
ipcMain.handle("environments:create", localWorkspaceOnly("environments:create", (_event, name, dataDir) => createLocalEnvironment(
  typeof name === "string" ? name : "",
  typeof dataDir === "string" ? dataDir : undefined,
)));
ipcMain.handle("environments:pick-dir", localWorkspaceOnly("environments:pick-dir", async () => {
  if (!mainWindow || mainWindow.isDestroyed() || serverModeEnvironment(environmentsState)) return { ok: false };
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, { properties: ["openDirectory", "createDirectory"] });
  const chosen = canceled ? null : filePaths[0];
  return chosen ? { ok: true, path: chosen } : { ok: false };
}));
ipcMain.handle("environments:add-from-link", localWorkspaceOnly("environments:add-from-link", (_event, link, name) => {
  return connectHostedWorkspace(link, typeof name === "string" ? name : undefined);
}));
// While the address is typed, the connect form asks this one public question
// (environments.cjs lookupServerAtAddress): one state, never a throw.
ipcMain.handle("environments:lookup-address", localWorkspaceOnly("environments:lookup-address", (_event, address) =>
  lookupServerAtAddress(typeof address === "string" ? address : "")));
ipcMain.handle("environments:forget", localWorkspaceOnly("environments:forget", (_event, id, purge) => forgetEnvironment(typeof id === "string" ? id : "", purge === true)));

// A cloud page can ask for the native chooser, not choose a destination or
// mutate the desktop's saved list. Only native menu clicks perform those acts.
ipcMain.handle("workspaces:state", workspaceOnly(() => workspaceSummary(environmentsState)));
let workspaceMenuOpen = false;
ipcMain.handle("workspaces:menu", workspaceOnly(async () => {
  if (workspaceMenuOpen) return;
  workspaceMenuOpen = true;
  try {
    const menu = Menu.buildFromTemplate(workspaceMenuTemplate(environmentsState, {
      onSwitch: (id) => void workspaceMenuAction(() => switchEnvironment(id)),
      onConnect: () => void workspaceMenuAction(openWorkspaceSettings),
      onForget: (id) => void workspaceMenuAction(() => forgetEnvironment(id)),
      onLeaveServerMode: () => void workspaceMenuAction(leaveServerMode),
    }));
    await new Promise((resolve) => menu.popup({ window: mainWindow, callback: resolve }));
  } finally {
    workspaceMenuOpen = false;
  }
}));

ipcMain.handle("desktop:capabilities", async (event) =>
  desktopCapabilities({
    remote: !senderIsLocal(event),
    platform: process.platform,
    env: process.env,
    packaged: app.isPackaged,
    localConnection: await cuaReady,
  }),
);

installOpenAtLogin({ ipcMain, app, guard: localWorkspaceOnly });

async function saveWorkspaceCredential(name, value, options) {
  const patchFor = CREDENTIAL_PATCH[name];
  if (!patchFor || typeof value !== "string") {
    throw new Error("Unsupported credential");
  }
  if (app.isPackaged && !(await safeStorage.isAsyncEncryptionAvailable())) {
    throw new Error("The operating-system credential store is unavailable");
  }
  const secret = value.trim();
  const applyToHarness = async () => {
    if (app.isPackaged && !serverReady) throw new Error("The embedded bot server is unavailable");
    // In development the server is a separately launched process, so it
    // cannot receive credentials from Electron at boot. Keep its established
    // local config path there; production always uses the encrypted store.
    const secretStorage = app.isPackaged ? "?secretStorage=external" : "";
    const response = await fetch(`http://127.0.0.1:${SERVER_PORT}/api/config${secretStorage}`, {
      method: "PUT",
      headers: desktopServerHeaders(
        { "content-type": "application/json" },
        { packaged: app.isPackaged, token: desktopMutationToken },
      ),
      body: JSON.stringify(patchFor(secret, options)),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(body?.error || `Could not save credential (HTTP ${response.status})`);
    return body;
  };
  if (!app.isPackaged) return applyToHarness();

  // Commit the encrypted value before the server makes it live. The shared
  // state rolls credentials.bin back if validation/reload fails, while also
  // keeping concurrent account and provider updates serialized.
  return updateSecureCredentialDocument(
    (credentials) => {
      if (secret) credentials[name] = secret;
      else delete credentials[name];
      return credentials;
    },
    applyToHarness,
  );
}

// Saved keys this launch could not read, and the person's way out: move the unreadable file aside and restart.
installCredentialStoreIpc({
  ipcMain,
  localOnly,
  unreadable: () => credentialStoreUnavailable,
  quitting: () => desktopShutdownStarted,
  moveAside: () => fs.renameSync(CREDENTIALS_FILE, `${CREDENTIALS_FILE}.unreadable-${Date.now()}`),
  log: slog,
  relaunch: relaunchAfterDesktopRemoteChange,
});

// "xaiVoiceKey" (an older renderer, a bot's credential card) is the xAI key
// since Grok voice runs on it (2026-10-14).
ipcMain.handle("credential:set", localOnly("credential:set", (_event, name, value, options) =>
  saveWorkspaceCredential(name === "xaiVoiceKey" ? "xaiApiKey" : name, value, options),
));

ipcMain.handle("approvals:set-trusted-mode", localOnly("approvals:set-trusted-mode", (_event, botId, mode, options) => {
  // Development uses a separately launched server, which is intentionally
  // outside this trust path. Never degrade this grant to loopback HTTP.
  if (!app.isPackaged || !serverProc) {
    throw new Error("Full and Custom approval modes require the embedded desktop server");
  }
  return trustedApprovalMode.request(serverProc, botId, mode, options);
}));

async function broadcastDesktopCapabilities() {
  const localConnection = await cuaReady;
  const build = (remote) =>
    desktopCapabilities({ remote, platform: process.platform, env: process.env, packaged: app.isPackaged, localConnection });
  const local = build(false);
  let redacted = null;
  // every window's page, and each account's page of the main window
  const pages = new Set(BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed()).map((window) => window.webContents));
  for (const origin of pageContexts?.openOrigins() ?? []) {
    const page = pageContexts.contentsFor(origin);
    if (page) pages.add(page);
  }
  for (const page of pages) {
    if (page.isDestroyed()) continue;
    let isLocal = false;
    try {
      isLocal = new URL(page.getURL()).origin === rendererOrigin();
    } catch {}
    if (!isLocal) redacted ??= build(true);
    page.send("desktop:capabilities-changed", isLocal ? local : redacted);
  }
}

// Cua Driver's macOS overlay covers only the primary display (trycua/cua#5336).
// When the agent point is on another display, Sagax paints a click-through cursor there.
const agentCursorOverlay = createAgentCursorOverlay({ BrowserWindow, screen });

setCuaStateListener((connection) => {
  cuaReady = Promise.resolve(connection);
  localComputerGrant.changed(connection);
  agentCursorOverlay.sync(connection);
  void broadcastDesktopCapabilities().catch((error) => {
    console.error("[desktop] capability broadcast failed:", error);
  });
});

const resyncAgentCursorOverlay = () => {
  try {
    agentCursorOverlay.sync(currentCuaConnection());
  } catch (error) {
    console.error("[desktop] agent cursor overlay sync failed:", error);
  }
};

app.on("browser-window-focus", (_event, { webContents }) => {
  if (!webContents.isDestroyed()) webContents.send("window:focus");
});

app.whenReady().then(async () => {
  // First thing once ready: no session but the app window's reaches the server.
  serverSessionGuard = { defaultSession: session.defaultSession, serverPort: () => SERVER_PORT };
  installSessionBlock(session.defaultSession, (line) => slog(`network: ${line}`));
  // The bots' temporary folders of the previous run (#2828), named under
  // its key: removed now, in the background.
  void sweepBotTmpRoot().catch(() => {});
  // screen is only safe after ready; keep the secondary cursor in sync with layout changes.
  screen.on("display-added", resyncAgentCursorOverlay);
  screen.on("display-removed", resyncAgentCursorOverlay);
  screen.on("display-metrics-changed", resyncAgentCursorOverlay);
  resyncAgentCursorOverlay();
  // Cached-before-the-fix attachment responses outlive `no-store`: entries
  // stored under the old one-year immutable policy can replay to a second
  // identity in this profile without the visibility gate re-running. The
  // first launch of each new version empties the HTTP cache, before any
  // window could serve one of those entries.
  // Notifications from the last run: re-attach what Notification Center
  // still lists, post again what quitting (an update) removed.
  if (process.platform === "darwin") {
    void desktopAttention.adoptDelivered().then(
      ({ adopted, reposted }) => { if (adopted || reposted) slog(`notifications: ${adopted} adopted, ${reposted} posted again`); },
      (error) => slog(`notifications: adopt failed: ${error?.message ?? error}`),
    );
  }
  await evictStartupCacheOnce({
    userData: app.getPath("userData"),
    currentVersion: app.getVersion(),
    clearCache: () => session.defaultSession.clearCache(),
    log: slog,
  });
  applyCaptureHotkey();
  if (desktopShutdownStarted) return;
  // Opened while an update was still copying its files (a silent Windows
  // install, 2026-10-19): the window used to come up on a bare "Not Found".
  // Wait until the bundle is whole; if it never is, the window's own load
  // recovery page says so.
  if (app.isPackaged) {
    const bundle = await waitForUiBundle({
      check: () => uiBundleState({ resourcesPath: process.resourcesPath }),
      onWaiting: (state) => {
        slog(`startup: the app's files are not all in place (${state.missing.slice(0, 5).join(", ")}); waiting, an update may still be installing`);
      },
    });
    if (!bundle.complete) {
      slog(`startup: files still missing after the wait (${bundle.missing.slice(0, 5).join(", ")})`);
    }
    if (bundle.waited) slog("startup: the app's files are in place; starting");
    if (desktopShutdownStarted) return;
  }
  session.defaultSession.on("will-download", (_event, item) => {
    item.setSavePath(collisionFreeDownloadPath(app.getPath("downloads"), item.getFilename()));
    revealDownloadWhenDone(item, (filePath) => shell.showItemInFolder(filePath));
  });
  // Read the registry before the lease: a named local environment is the one
  // this launch owns its data dir for, so the lease and the child's
  // SAGAX_DATA_DIR must both follow it. Dev mode keeps today's behavior.
  // An organization server saved as active is drawn from this app's bundle
  // from the first page on (bundled-ui.cjs).
  environmentsState = readEnvironments();
  syncBundledUi();
  // A named environment whose folder is gone (unmounted volume, deleted) is
  // NOT leased or created at boot — that would silently raise an empty setup
  // where the person's data used to be. Come up on This computer and say so;
  // this mirrors the unhealthy-boot fallback below, before anything touches
  // the missing dir. Dev mode keeps today's behavior.
  let bootDataDir = desktopDataDir();
  if (app.isPackaged) {
    const boot = bootEnvironmentDir(environmentsState, desktopDataDir());
    if (boot.fellBack) {
      slog(`boot environment ${boot.missingDir} is missing; falling back to the default data dir`);
      persistEnvironments({ ...environmentsState, activeId: LOCAL_ID });
      dialog.showErrorBox(
        "The environment's folder is missing",
        `${boot.missingDir} is not there anymore, so Sagax came up on this computer's default data folder instead. Restore or remount that folder, then choose the environment again from the Server menu.`,
      );
    }
    bootDataDir = boot.dataDir;
  }
  if (app.isPackaged) {
    try {
      // Acquire before either plaintext credential migration reads or writes
      // config.json. The parent retains ownership across utility-child port
      // fallbacks and restarts for the entire desktop process lifetime.
      desktopDataDirLease = await waitForLease(() => acquireDataDirLease(bootDataDir, {
        legacyDataDir: path.join(app.getPath("home"), ".opengrokbot"),
      }));
      runningDataDir = bootDataDir;
    } catch (error) {
      dialog.showErrorBox(
        "Sagax could not start safely",
        error?.message ?? "Another process is using this Sagax data folder.",
      );
      app.quit();
      return;
    }
  }
  if (app.isPackaged) {
    // A packaged launch smoke must not take sagax:// away from the installed app.
    if (process.env.SAGAX_SMOKE_TEST !== "1" && !PERF_BENCH) app.setAsDefaultProtocolClient(URL_SCHEME);
  }
  // Chromium adds the mutation capability below JavaScript (packaged
  // builds), so renderer requests can mutate the local harness while a
  // Full-access shell using curl cannot impersonate the person operating
  // the desktop app. The YouTube player's Referer rule runs in every build.
  installRequestHeaderRules({ mutationHeader: app.isPackaged });
  // A runtime Dock image overrides the bundle icon with a flat PNG, which
  // on macOS 26 discards the Liquid Glass rendering (build/icon.icon) and
  // drops the icon into the gray "squircle jail". Packaged builds keep the
  // system icon. Unpackaged dev runs get the same compiled icon from
  // scripts/dev-desktop.mjs; the flat PNG is only the fallback
  // when that script could not run (no Xcode actool).
  // The person's custom app icon (Settings > Appearance) wins over both;
  // it is their choice to trade the Liquid Glass rendering for it.
  const customAppIcon = savedAppIcon();
  if (customAppIcon) { try { showAppIcon(customAppIcon); } catch (error) { console.warn("[app-icon] restore failed", error); } }
  else if (process.platform === "darwin" && !app.isPackaged && !devBundleHasSystemIcon()) app.dock.setIcon(APP_ICON);
  windowlessLaunch.arm({ app, userDataDir: app.getPath("userData") });
  startupPhase("reading saved credentials");
  secureCredentials = await loadSecureCredentials();
  // The AssemblyAI key only fed the removed Teach a skill recorder, and its
  // set/clear handler went with it; drop the orphaned secret rather than
  // keep a third-party key at rest with no way to remove it.
  if (secureCredentials && Object.hasOwn(secureCredentials, "assemblyAiApiKey") && !credentialStoreUnavailable) {
    try {
      const { assemblyAiApiKey: _removed, ...rest } = secureCredentials;
      await saveSecureCredentials(rest);
      secureCredentials = rest;
    } catch (error) {
      slog(`orphaned AssemblyAI key not removed: ${error?.message ?? error}`);
    }
  }
  if (app.isPackaged) {
    await secureWorkspaceConfig();
  }
  // Boot migrations above are deliberately sequential. From this point on,
  // every account/API-key writer must use the shared serialized state.
  // An unreadable store must not become a WRITE of an empty document.
  secureCredentialState = createSecureCredentialState(secureCredentials, saveSecureCredentials, {
    writable: !credentialStoreUnavailable,
  });
  secureCredentials = secureCredentialState.read();
  startupPhase("preparing the credential store");
  if (app.isPackaged) await ensurePhoneSecretIdentity();
  if (app.isPackaged) await ensureMcpOAuthKey();
  desktopRemoteAccess = desktopCompanionAccess(secureCredentials);
  const hostedAccount = desktopRemoteAccess ? null : ensureCompanionAccountService();
  // Display capture remains user-initiated. The renderer first sends a
  // short-lived one-shot intent, then calls getDisplayMedia in the same click.
  // The handler binds that request to the same frame/origin and requires
  // Electron's active user-gesture signal. A screen preview intent never gets
  // audio; a listen intent (#4100) gets the computer's sound only (Windows,
  // and macOS where the shell gives it), never on Linux.
  if (process.platform === "darwin" || process.platform === "linux" || process.platform === "win32") {
    session.defaultSession.setDisplayMediaRequestHandler(
      (request, callback) => {
        displayMediaRequestCount += 1;
        const kind = displayMediaGuard.consumeKind(request, rendererOrigin());
        if (kind === "listen") {
          desktopCapturer
            .getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } })
            .then((sources) => respondToDisplayMediaRequest(callback, listenResponse(process.platform, sources[0] ?? null)))
            .catch((error) => {
              console.warn("[listening] computer sound source failed:", error);
              respondToDisplayMediaRequest(callback, {});
            });
          return;
        }
        if (kind !== "preview" || process.platform === "win32") {
          respondToDisplayMediaRequest(callback, {});
          return;
        }

        const capabilities = desktopCapabilities({
          platform: process.platform,
          env: process.env,
          packaged: app.isPackaged,
        });
        const captureHost =
          process.platform === "darwin" ? "darwin" : capabilities.host.session;
        if (!capabilities.screenPreview.available) {
          respondToDisplayMediaRequest(callback, {});
          return;
        }

        desktopCapturer
          .getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } })
          .then((sources) => {
            const source = selectCaptureSource({
              sources,
              host: captureHost,
              primaryDisplayId:
                process.platform === "linux" && captureHost === "x11"
                  ? screen.getPrimaryDisplay().id
                  : null,
            });
            if (!source) {
              console.warn(
                `[screen-preview] rejected ${captureHost} source set (${sources.length} candidates)`,
              );
            }
            respondToDisplayMediaRequest(callback, source ? { video: source } : {});
          })
          .catch((error) => {
            console.warn("[screen-preview] source discovery failed:", error);
            respondToDisplayMediaRequest(callback, {});
          });
      },
      { useSystemPicker: false },
    );
  }
  registerCuaIpc();
  androidDevice.registerIpc(ipcMain);
  registerUpdaterIpc({ pageAllowed: updaterPageAllowed });
  // Start the CUA daemon before the window so the harness can pick up the
  // connection descriptor on first render. Never blocks window creation on
  // failure — computer use degrades to "unavailable", the rest still works.
  cuaReady =
    !desktopRemoteAccess && (process.platform === "darwin" || process.platform === "linux" || process.platform === "win32")
      ? startCua().catch((e) => {
          console.error("[cua] start failed:", e);
          return { mode: "unavailable", reason: String(e) };
        })
      : Promise.resolve({ mode: "unavailable", reason: "unsupported-platform" });
  if (desktopRemoteAccess) {
    try {
      desktopCompanionRelay = await startDesktopCompanionRelay({
        access: desktopRemoteAccess,
        staticDir: app.isPackaged
          ? path.join(process.resourcesPath, "ui")
          : path.join(app.getAppPath(), "dist"),
      });
      SERVER_PORT = desktopCompanionRelay.port;
      serverReady = true;
    } catch (error) {
      serverReady = false;
      slog(`desktop companion relay failed: ${error?.message ?? error}`);
    }
  } else if (app.isPackaged && serverModeEnvironment(readEnvironments()) && readEnvironments().personal !== true) {
    // Server mode: every bot runs on the organization's server. No local
    // server starts until the person opens Personal (it starts then, and
    // with the app from then on), so nothing of this computer's own runs in
    // the background. Leaving server mode restarts the app.
    slog("server mode: the local server is not started");
  } else if (app.isPackaged) {
    const booted = await startServerPackaged();
    const fallback = async () => {
      if (desktopShutdownStarted || localSwitchInFlight || serverSupervisor.ownedChild()) return;
      // A named environment failed the whole port schedule: it may live on a
      // disk that went away mid-boot. Fall back to This computer once so the
      // app always comes up somewhere, and say what happened.
      slog(`boot environment ${bootDataDir} did not start; falling back to the default data dir`);
      persistEnvironments({ ...environmentsState, activeId: LOCAL_ID });
      try {
        desktopDataDirLease?.release();
      } catch (error) {
        slog(`boot fallback lease release failed: ${error?.message ?? error}`);
      }
      desktopDataDirLease = null;
      try {
        desktopDataDirLease = acquireDataDirLeaseFor(desktopDataDir());
        runningDataDir = desktopDataDir();
      } catch (error) {
        dialog.showErrorBox(
          "Sagax could not start safely",
          error?.message ?? "Another process is using this Sagax data folder.",
        );
        app.quit();
        return;
      }
      const retried = await startServerPackaged();
      if (retried === true || (retried.pending && (await retried.adoption) === "adopted")) {
        dialog.showErrorBox(
          "The environment was unhealthy",
          `Sagax could not start on ${bootDataDir} and came up on this computer's default data folder instead. Choose that environment again from the Server menu once it is available.`,
        );
      } else if (retried === false && !desktopShutdownStarted) {
        dialog.showErrorBox(
          "Sagax could not start",
          `Sagax could not start on ${bootDataDir} or on this computer's default data folder. Check that both folders are readable, then start the app again.`,
        );
        app.quit();
      }
    };
    if (bootDataDir !== desktopDataDir() && runningDataDir === bootDataDir) {
      if (booted === false) await fallback();
      else if (booted.pending) {
        // Leave the window usable. A late adoption ends startup here. Only
        // the original child's confirmed exit can trigger deferred fallback.
        const lease = desktopDataDirLease;
        const exited = utilityServerExits.get(serverSupervisor.ownedChild());
        void Promise.all([booted.adoption, exited]).then(([outcome]) => {
          if (outcome !== "adopted" && lease === desktopDataDirLease) return fallback();
        }).catch((error) => slog(`boot fallback failed: ${error.message}`));
      }
    }
  }
  if (desktopShutdownStarted) return;
  // The hosted Sagax Admin portal does not start with the desktop:
  // no saved company connection, no company cloud backups, no portal policy.
  // The companion the user left on comes back without anyone finding the
  // toggle again — one attempt, after the harness port is settled, with the
  // exact options the IPC handler uses. A failure surfaces in companionState
  // (the panel shows the error) rather than retrying; and it never delays
  // the window.
  if (!desktopRemoteAccess && serverReady && companionEnabledAtRest()) {
    // Wait until a saved organisation policy is known: it may turn remote access off.
    void (managedDesktop?.whenRestored() ?? Promise.resolve())
      .then(() => startDesktopCompanion({ waitForHosted: false, remember: false }))
      .catch(error => slog(`companion auto-start skipped: ${error?.message ?? error}`));
  }
  setLocalOrigin(rendererOrigin());
  // Device permissions (microphone, notifications, clipboard) are for the
  // local UI only; privileged capabilities (camera, geolocation, USB, MIDI,
  // serial) stay off. Client mode's loopback relay is the local UI.
  // Voice mode in server mode: the bundled UI drawn on the organization
  // server's origin (bundled-ui.cjs) may open the microphone, nothing else.
  // The active paired server, in this window's main frame, may also write
  // the clipboard (its copy buttons), and use the microphone once the person
  // allowed it (askRemoteMicrophone); it never reads the clipboard, and each
  // request is decided again, so a server switch withdraws it at once.
  appPermissions = appPermissionHandlers({
    rendererOrigin,
    mainContents: () => mainPage(),
    microphoneOrigins: () => [bundledOrigin(environmentsState)],
    activeRemoteOrigin: () => activeEnvironment(environmentsState)?.origin ?? null,
    activeRemoteMicrophone: () => activeEnvironment(environmentsState)?.microphone === true,
    askRemoteMicrophone,
    askSystemMicrophone: nativeActions.appleMediaPermissions ? () => systemPreferences.askForMediaAccess("microphone") : undefined,
  });
  session.defaultSession.setPermissionRequestHandler(appPermissions.request);
  session.defaultSession.setPermissionCheckHandler(appPermissions.check);
  // Server mode: this app bridges the organization's bots to this computer
  // for the signed-in person (electron/desktop-bridge.mjs).
  desktopBridge().sync();
  // Each saved grant checks the server before registration and retries
  // when its capability descriptor is temporarily unavailable.
  sharingController().start();
  void agentSessions.start().catch(() => slog("Coding session hooks could not start."));
  startupPhase("opening the workspace");
  let restoredOrganizationEntry = false;
  await workspaceMenuAction(async () => { restoredOrganizationEntry = await organizationEntry.restore(); });
  organizationEntryReady = true;
  // A cold-start action owns its first navigation. Starting the default load
  // first would let the action abort that unawaited navigation immediately.
  const deliveredOrganizationEntry = await deliverOrganizationEntry();
  if (!windowlessLaunch.bootOpensWindow()) slog("windowless helper launch: no window at boot (#6555)");
  else if (!restoredOrganizationEntry && !deliveredOrganizationEntry && (!mainWindow || mainWindow.isDestroyed())) createWindow();
  void upgradeSavedOrganizationServers().catch((error) => slog(`organization server upgrade failed: ${error?.message ?? error}`));
  startupPhase("workspace window created");
  // Reconcile incomplete setup and resume interrupted sign-out only after the
  // local app is usable. This background network work never gates LAN pairing
  // or the first window.
  if (hostedAccount) void hostedAccount.restore().catch(() => {});
  // in-app auto-update (packaged only) — checks GitHub releases and downloads
  // by itself; only "Restart to update", the person's click, installs
  if (!PERF_BENCH) startUpdater();
  refreshApplicationMenu();
  applyUsageTray();
  // the window the red button hid (macOS) comes back as it was, on a link or
  // on activate: the Dock icon, or the app opened again (windowless-launch.mjs)
  openWindowForLink = installWindowReopen({ app, mainWindow: () => mainWindow, allWindows: () => BrowserWindow.getAllWindows(), createWindow });
}).finally(() => allWindowsClosedQuit.settleStartup());

// The startup splash is the only window while boot runs; its recovery
// timers can destroy it mid-boot (issue #2028). An unconditional
// last-window-closed quit would fire there, killing the app before the
// server child forks — exactly the exit the recovery was meant to avoid.
const allWindowsClosedQuit = createAllWindowsClosedQuit({
  app,
  allWindows: () => BrowserWindow.getAllWindows(),
});

// EMBEDDING.md lifecycle rule: defer the first quit until the embedded
// daemon's async cleanup completes — it can't run after the host exits.
// Cap the defer so a wedged daemon cannot keep the app alive forever.
const CUA_STOP_TIMEOUT_MS = 2500;
let cuaCleanedUp = false;
let signalQuitRequested = false;

// Package managers, desktop watchdogs, and terminal launchers commonly stop
// Linux apps with SIGTERM/SIGINT. Convert the first signal into Electron's
// normal quit path so the embedded server, Cua descriptor/socket, and private
// AppImage stage receive the same bounded cleanup as a window close. A second
// signal keeps Node's default force-quit behavior because these are `once`
// listeners.
const requestSignalQuit = () => {
  if (signalQuitRequested) return;
  signalQuitRequested = true;
  app.quit();
};
process.once("SIGINT", requestSignalQuit);
process.once("SIGTERM", requestSignalQuit);

app.on("before-quit", (e) => {
  if (!desktopShutdownStarted) slog("before-quit origin: " + (new Error().stack?.match(/main\.mjs:\d+:\d+/g)?.slice(1).join(", ") || "native"));
  desktopShutdownStarted = true;
  const stoppingWorker = machineWorker.stop();
  retroAssistantWindow.close();
  floatingBotWindows.closeAll();
  dataWindows.closeAll();
  artifactWindows.closeAll();
  mascotHotkey.dispose();
  botHotkeys.dispose();
  captureHotkey.dispose();
  usageTray.dispose();
  companyBackupSchedule?.close();
  orgLibrary?.close();
  managedDesktop?.close();
  companyBackupController?.abort();
  computerSharing?.close();
  desktopBridgeConnector?.close();
  agentSessions.close();
  if (cuaCleanedUp) return;
  e.preventDefault();
  // Cancel a scheduled recovery before yielding, and stop the owned child
  // even if it has not passed its boot probe yet.
  const stoppingServer = serverSupervisor.shutdown();
  // Release the sleep blocker synchronously; child shutdown is awaited below.
  syncCompanionKeepAwake(false, false);
  routineWake.stop();
  try {
    desktopCompanionRelay?.close?.();
  } catch {}
  // a live dictation session runs its own helper child that holds the mic —
  // stop it here so quitting never orphans a recording process
  if (nativeActions.appleSpeech) stopSpeech();
  try {
    agentCursorOverlay.stop();
  } catch {}
  const ownedHelperCleanup = Promise.race([
    Promise.all([
      stopCua().catch(() => {}),
      // Both listeners reachable from outside the app are owned children.
      // Shut the connector down first, then the sidecar, without changing the
      // remembered toggle the next launch will restore.
      stopDesktopCompanion({ remember: false }).catch(() => {}),
    ]),
    new Promise((resolve) => setTimeout(resolve, CUA_STOP_TIMEOUT_MS).unref()),
  ]);
  const cleanup = Promise.all([
    stoppingWorker.catch(() => {}),
    ownedHelperCleanup,
    // The organization sign-in cookie is on disk before the process ends.
    flushSessionCookies(session.defaultSession, { log: slog }),
    stoppingServer.then((stopped) => {
      if (!stopped) slog("server child did not stop before desktop exit; retaining the data-directory lease");
    }),
  ]);
  cleanup.then(() => {
    cuaCleanedUp = true;
    app.quit();
  });
});

function releaseDesktopDataDirLease() {
  if (!desktopDataDirLease) return;
  try {
    desktopDataDirLease.release();
    desktopDataDirLease = null;
  } catch (error) {
    // Never print the private child capability. Lease errors contain only the
    // data-safety reason and, for contention, the owning process id.
    slog(`data-directory lease release failed: ${error?.message ?? error}`);
  }
}

// before-quit is deliberately too early: this app defers it while owned
// helpers shut down. will-quit is the final Electron lifecycle boundary; the
// process hook covers app.exit()/fatal exits that bypass it.
app.on("will-quit", releaseDesktopDataDirLease);
app.on("will-quit", () => { mascotHotkey.dispose(); botHotkeys.dispose(); captureHotkey.dispose(); quickBar.dispose(); usageTray.dispose(); });
process.once("exit", releaseDesktopDataDirLease);
