import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { useDuetPhone } from "@/lib/interface-layout";
import { SkeletonRows } from "./components/Skeleton";
import { t } from "./lib/i18n";
import App from "./App";
import {
  BROWSER_SIGN_IN_FAILED, pairingScreenReason, pairPromptIsStale, previewBrowserSignIn, resolveSessionState, takeBrowserSignInFromLocation, takePairingFromLocation, takeInvitedEmailFromLocation,
  type SessionState,
} from "./lib/session";
import { servedPage } from "./lib/desktop";
import { applyBrand, bootstrapBrand } from "./lib/brand";
import { allowUiSnapshot, clearUiSnapshot, readUiSnapshot, setLaunchSnapshot } from "./lib/ui-snapshot";
import { holdWrites, releaseWrites, writesHeld } from "./lib/write-gate";
import { applySkin, applySkinDepth, applySkinTexture, installSkinAutoFollow, readSkin, readSkinDepth, readSkinTexture } from "./lib/skins";
import { applyFont, applyResponseFont, readFont, readResponseFont } from "./lib/fonts";
import { applyAccessibility, installAccessibility } from "./lib/accessibility-preferences";
import { applySoftwareRendering } from "./lib/software-rendering";
import { installDesktopShellPreferences } from "./lib/desktop-shell-preferences";
import { installMenuBarUsage } from "./lib/menu-bar-usage";
import { migrateInterfaceModeToAdvancedOnce, retireLegacyInterfaceMode } from "./lib/interface-mode";
import { BrowserSignInPage } from "./pair/BrowserSignInPage";
import { PairPage } from "./pair/PairPage";
import { rememberOpenThreadHash } from "./lib/open-thread-hash";
import { syncUserPreferences } from "./lib/user-preferences-sync";
import { cacheSignInProfileFromSession } from "./lib/sign-in-profile-cache";
import { startPresence } from "./lib/presence";
import { startRoutineAwayBeat } from "./lib/routine-away-beat";
import { installAnimationPause } from "./lib/animation-pause";
import { installConsoleRing } from "./lib/console-ring";
import { installOverlayScrollbars } from "./lib/overlay-scrollbars";
import { trackInputModality } from "./lib/input-modality";
import { syncDesktopAppearance } from "./lib/desktop-appearance-sync";
import { JoinPage, takeInviteTokenFromLocation } from "./pair/JoinPage";
import { PageBoundary } from "./components/PageBoundary";
import { isPageWindowLocation, PageWindowFrame } from "./components/artifacts/PageWindowChrome";
import "./styles.css";

// Before the first paint, not inside a component: stamping the skin during
// render would show one frame of the default palette first. The brand (window
// title, accent) is fetched the same way so a white-labelled deployment never
// flashes the default name; it waits at most a moment and falls back silently.
// The detached Hibou 98 assistant window loads this bundle too, on its own
// query; it draws only the assistant (electron/retro-assistant-window.mjs).
const detachedAssistant = new URLSearchParams(location.search).get("omb-retro-assistant") === "1";
if (detachedAssistant) document.documentElement.dataset.retroDetached = "";
// A floating bot's desktop window loads it too, on its own query: it draws
// one bot and its balloon (electron/floating-bot-window.mjs).
const floatingBot = new URLSearchParams(location.search).get("omb-floating-bot") === "1";
const quickPanel = Boolean(window.quickPanel);
if (floatingBot || quickPanel) document.documentElement.dataset.floatingBot = "";
// After the window flags, so a floating mascot or Hibou 98 is not paused
// just because its window is never the focused one.
installAnimationPause();
// The window's console lines, redacted, for Settings > Download logs.
installConsoleRing();
// Scrollbars draw over the content and fade when unused (styles.css).
installOverlayScrollbars();
// a mouse click never draws the keyboard focus ring (#4156)
trackInputModality();

// Slice 7: an "Open in Sagax" link survives the sign-in (/pair, Perspicax).
rememberOpenThreadHash();

// The old always-on key is not a choice. Drop it before the first paint.
retireLegacyInterfaceMode();
// A desktop window drawing without a GPU marks the page, so its glass pop-ups
// go solid before the first paint instead of blurring on the CPU.
applySoftwareRendering();
applySkin(readSkin());
applySkinDepth(readSkinDepth());
applySkinTexture(readSkinTexture());
// Auto (Settings > Appearance > Skin): the system's light or dark, live.
installSkinAutoFollow();
applyFont(readFont());
applyResponseFont(readResponseFont());
// Settings > Appearance > Accessibility: motion, contrast, text size.
installAccessibility();
// Hardware acceleration and spell checking, handed to the desktop shell.
installDesktopShellPreferences();
installMenuBarUsage();

/** A pairing link lands on /pair. A remote browser without a session lands
 * there too, because every API call would otherwise fail with "pair this
 * device"; on the owner's own machine the server trusts loopback and this
 * check is a single fast request. On that machine /pair is only the stale
 * address the window restored (2026-11-20), so the server is asked first. */
async function chooseRoot(): Promise<React.ReactNode> {
  if (detachedAssistant) {
    const { DetachedAssistant } = await import("./components/retro-assistant/DetachedAssistant");
    return <DetachedAssistant />;
  }
  if (quickPanel) {
    const { QuickPanel } = await import("./components/quick-bar/QuickPanel");
    return <QuickPanel />;
  }
  if (floatingBot) {
    const { FloatingBotWindow } = await import("./components/floating-bots/FloatingBotWindow");
    return <FloatingBotWindow />;
  }
  // 2026-11-20: the desktop window restores the address it was on, so one visit to
  // /pair left the Personal app on the pairing screen for good. The server still
  // decides who is home; a remote browser keeps being sent to the pairing screen.
  let resolved: SessionState | null = null;
  if (!servedPage() && location.pathname === "/pair" && !/[#&](?:code|signin)=/.test(location.hash)) {
    resolved = await resolveSessionState();
    if (pairPromptIsStale({ served: false, pathname: location.pathname, hash: location.hash }, resolved)) history.replaceState(null, "", `/${location.search}`);
  }
  // An invite link works without a session: redeeming it is the sign-in.
  if (location.pathname === "/join") return <JoinPage initialToken={takeInviteTokenFromLocation()} />;
  if (location.pathname === "/pair") {
    // A browser sign-in link carries a one-time credential: whose server it is, then one Continue.
    const signIn = takeBrowserSignInFromLocation();
    if (signIn) {
      const preview = await previewBrowserSignIn(signIn);
      return preview ? <BrowserSignInPage credential={signIn} owner={preview.owner} /> : <PairPage initialCode={null} reason={BROWSER_SIGN_IN_FAILED} />;
    }
    const pairing = takePairingFromLocation();
    // This machine's own page, and the server says it is not home: the pairing
    // screen stays, with the server's reason (refused, or service trust only).
    return <PairPage initialCode={pairing.code} autoSubmit={pairing.auto} initialEmail={takeInvitedEmailFromLocation()} reason={pairingScreenReason(resolved)} />;
  }
  // 2026-10-20: a deploy, a restart or a provider that is slow to confirm a
  // sign-in is retried in silence; the sign-in screen only for a real end.
  const session = resolved ?? await resolveSessionState();
  launchSessionUnreachable = session.kind === "unreachable";
  if (session.kind === "session") {
    try {
      const res = await fetch("/api/auth/session", { credentials: "same-origin" });
      if (res.ok) cacheSignInProfileFromSession(await res.json());
    } catch {
      /* offline */
    }
  }
  if (session.kind === "unauthenticated") return <PairPage initialCode={null} reason={pairingScreenReason(session)} />;
  // A service-trust server answers this machine's requests without a session
  // but refuses to let it manage anything: sign in first, as a remote browser would.
  if (session.kind === "loopback" && session.trust === "service") return <PairPage initialCode={null} reason={pairingScreenReason(session)} />;
  if (location.pathname === "/desktop-viewer") {
    const { DesktopViewer } = await import("./components/DesktopViewer");
    return <DesktopViewer />;
  }
  // The experimental Data window: one bot's Data results on their own
  // (src/components/data/DataWindow.tsx, electron/data-window.mjs).
  // An artifact in a window of its own (src/components/artifacts/ArtifactStandaloneWindow.tsx,
  // electron/artifact-window.mjs) is a page beside the app in the same way.
  const artifactWindow = location.pathname === "/artifact-window";
  const dataWindow = location.pathname === "/data-window" || artifactWindow;
  // A signed-in person on an organization server: their preferences come
  // from the server before the app draws (src/lib/user-preferences-sync.ts).
  if (session.kind === "session") {
    await syncUserPreferences();
    applySkin(readSkin());
    applySkinDepth(readSkinDepth());
    applySkinTexture(readSkinTexture());
    applyFont(readFont());
    applyResponseFont(readResponseFont());
    applyAccessibility();
    // online, away, offline (organization server; elsewhere the route answers
    // 404). The main window reports it; a Data window beside it does not.
    if (!dataWindow) void startPresence();
  }
  // Once per person: a stored Simple becomes Advanced (2026-10-16). After
  // the organization record above, so its marker counts and no device moves
  // the person twice; a Simple chosen afterwards stays.
  migrateInterfaceModeToAdvancedOnce();
  // The desktop app on a personal computer hands its look to the paired
  // phone (Same as my computer) and wears a look the phone chose
  // (src/lib/desktop-appearance-sync.ts). Elsewhere the route answers 404.
  if (session.kind === "loopback" && !dataWindow) void syncDesktopAppearance();
  // "Only when I'm here" routines on a solo server (src/lib/routine-away-beat.ts;
  // an organization server answers 404 and its presence is the signal).
  if ((session.kind === "loopback" || session.kind === "session") && !dataWindow) void startRoutineAwayBeat();
  if (artifactWindow) {
    const { ArtifactStandaloneWindow } = await import("./components/artifacts/ArtifactStandaloneWindow");
    return <ArtifactStandaloneWindow />;
  }
  if (dataWindow) {
    const { DataWindow } = await import("./components/data/DataWindow");
    return <DataWindow />;
  }
  appForOwnerHere = session.kind === "loopback" && session.trust !== "service";
  return <App />;
}

/** chooseRoot drew the workspace for the owner on this computer (the only
 * one whose page keeps a launch snapshot, src/lib/ui-snapshot.ts). */
let appForOwnerHere = false;
let launchSessionUnreachable = false;
const workspacePage = !detachedAssistant && !floatingBot && !quickPanel && location.pathname === "/";

// A floating bot's window makes no request of its own: its texts arrive translated from the main page.
async function launch(): Promise<void> {
  const container = document.getElementById("root")!;
  // The workspace as this computer's page last showed it, drawn before the
  // local server answers: read only until the server's own snapshot
  // replaces it (store "hydrate"); writes wait (write-gate.ts). The server
  // still decides who is looking, right after.
  const snapshot = workspacePage ? await readUiSnapshot() : null;
  if (snapshot) {
    applyBrand(snapshot.brand);
    setLaunchSnapshot(snapshot);
    holdWrites();
    migrateInterfaceModeToAdvancedOnce();
    const root = createRoot(container);
    // A stored drawing the page cannot render (an older or damaged file)
    // would show the error screen on every launch, since nothing replaces
    // the file until the store hydrates. Drop it and start from the server.
    let drawingDropped = false;
    const dropDrawing = () => {
      if (drawingDropped || !writesHeld()) return;
      drawingDropped = true;
      clearUiSnapshot();
      setLaunchSnapshot(null);
      releaseWrites();
      setTimeout(() => root.render(<StrictMode><PageBoundary key="live"><App /></PageBoundary></StrictMode>), 0);
    };
    root.render(<StrictMode><PageBoundary onError={dropDrawing}><App /></PageBoundary></StrictMode>);
    const [, chosen] = await Promise.all([bootstrapBrand(), chooseRoot()]);
    allowUiSnapshot(appForOwnerHere);
    // An unreachable server is not news about who is looking: the drawing
    // stays until the server answers or the launch gives up on it.
    if (!appForOwnerHere && !launchSessionUnreachable) {
      // Not the owner here any more (paired, service trust, signed out):
      // the stored drawing goes, and so does its file.
      clearUiSnapshot();
      setLaunchSnapshot(null);
      releaseWrites();
      root.render(<StrictMode><PageBoundary>{chosen}</PageBoundary></StrictMode>);
    }
    return;
  }
  // Only a cold workspace waits with no content while the session resolves.
  const workspaceRoot = workspacePage ? createRoot(container) : null;
  workspaceRoot?.render(<LaunchPlaceholder />);
  // A page's own window has its window buttons and drag strip from the first
  // frame, through the sign-in screen and an error (M-20261207-027).
  const pageWindowRoot = isPageWindowLocation(location) ? createRoot(container) : null;
  pageWindowRoot?.render(<StrictMode><PageWindowFrame /></StrictMode>);
  const [, chosen] = await Promise.all([floatingBot || quickPanel ? undefined : bootstrapBrand(), chooseRoot()]);
  // A restored /pair address went back to "/" in chooseRoot (2026-11-20): this
  // launch is the owner's workspace all the same, so it may store the next one.
  allowUiSnapshot((workspacePage || location.pathname === "/") && appForOwnerHere);
  if (pageWindowRoot) pageWindowRoot.render(<StrictMode><PageWindowFrame><PageBoundary>{chosen}</PageBoundary></PageWindowFrame></StrictMode>);
  else (workspaceRoot ?? createRoot(container)).render(<StrictMode><PageBoundary>{chosen}</PageBoundary></StrictMode>);
}
function LaunchPlaceholder() {
  return useDuetPhone()
    ? <SkeletonRows label={t("app.connecting")} className="h-full justify-center gap-6 bg-app px-5" />
    : null;
}

void launch();
