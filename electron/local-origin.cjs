// Which page is asking. The main window shows either the local server's UI or
// a paired remote server's UI; anything that touches THIS computer (screen,
// files, logins, helpers, updater, local control) answers only the former.
// main.mjs sets the local origin once it knows the port; every IPC module
// wraps its handlers with localOnly(). Pure, so it is unit-tested.
let localOrigin = null;
// The organization server's origin while the main window draws this app's
// own bundle there (electron/bundled-ui.cjs), else null. Only its main frame
// counts, and only for the desktop-UI channels (desktopUiOnly): floating
// bots, window controls, links, confirmations, the updater. Anything that
// touches this computer's files, screen, logins or helpers stays localOnly,
// except Show in folder (desktop:reveal-file), which the desktop's own UI
// may call and which returns no file bytes.
let bundledOrigin = null;

function setLocalOrigin(origin) {
  localOrigin = typeof origin === "string" && origin ? origin : null;
}

function setBundledOrigin(origin) {
  bundledOrigin = typeof origin === "string" && origin ? origin : null;
}

function getLocalOrigin() {
  return localOrigin;
}

/** The origin of the frame that sent an IPC message, or null when unknown. */
function senderOrigin(event) {
  const frameUrl = event?.senderFrame?.url;
  // Electron can briefly report an empty URL for the main frame while the
  // local renderer is committing a navigation (including after restoring a
  // company workspace). Fall back to WebContents only for that exact main
  // frame. A child frame with an empty URL still fails closed: it must never
  // inherit the trusted origin of its parent page.
  const emptyKnownChild =
    event?.senderFrame &&
    event?.sender?.mainFrame &&
    event.senderFrame !== event.sender.mainFrame;
  const url = frameUrl || (!emptyKnownChild && typeof event?.sender?.getURL === "function" ? event.sender.getURL() : "");
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function isLocalSender(event) {
  // Until the local origin is known nothing is local: fail closed.
  return localOrigin !== null && !!event?.senderFrame && event.senderFrame === event.sender?.mainFrame && senderOrigin(event) === localOrigin;
}

/** The bundled organization page: the main frame of a window, on the
 * bundled origin. A subframe never qualifies. */
function isBundledSender(event) {
  if (bundledOrigin === null || !event?.senderFrame || !event?.sender?.mainFrame) return false;
  if (event.senderFrame !== event.sender.mainFrame) return false;
  return senderOrigin(event) === bundledOrigin;
}

/** The desktop's own UI: the local page, or this app's bundle drawn on the
 * organization server's origin. */
function isDesktopUiSender(event) {
  return isLocalSender(event) || isBundledSender(event);
}

/** Like localOnly, for the channels the desktop's UI uses whatever server
 * it shows (see setBundledOrigin). */
function desktopUiOnly(channel, handler) {
  return (event, ...args) => {
    if (!isDesktopUiSender(event)) throw new Error(`${channel} is only available in this app's own window`);
    return handler(event, ...args);
  };
}

/** Wrap an ipcMain.handle handler so a page that is not the local server's
 * UI gets a clear error instead of an answer. */
function localOnly(channel, handler) {
  return (event, ...args) => {
    if (!isLocalSender(event)) throw new Error(`${channel} is only available while using the local server`);
    return handler(event, ...args);
  };
}

/** Same for ipcMain.on / sendSync: answer `denied` and stop. */
function localOnlySync(channel, handler, denied = false) {
  return (event, ...args) => {
    if (!isLocalSender(event)) {
      event.returnValue = denied;
      return;
    }
    return handler(event, ...args);
  };
}

/** Only the saved personal server's own top frame can drive app updates. */
function isPersonalServerPage(event, contexts, environments) {
  if (!event?.senderFrame?.url || event.senderFrame !== event.sender?.mainFrame) return false;
  const own = contexts?.originOf(event.sender);
  return Boolean(own && senderOrigin(event) === own && environments.some(entry => !entry.org && entry.origin === own));
}

module.exports = {
  isPersonalServerPage,
  desktopUiOnly, getLocalOrigin, isBundledSender, isDesktopUiSender, isLocalSender, localOnly, localOnlySync, senderOrigin,
  setBundledOrigin, setLocalOrigin,
};
