// The page the main window shows when the local server never came up (#6833:
// moved out of the boot caller unchanged). Built at failure time, not import
// time: the message depends on how the boot failed, and the log path comes
// from the caller so Windows and Linux users see their real location instead
// of a macOS guess. The link opens the log through the window's
// setWindowOpenHandler, which routes to the platform handler.

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

export function buildBootErrorPage({ allPortsOccupied, serverLogPath, toHref }) {
  const serverLogHref = toHref(serverLogPath);
  const reason = allPortsOccupied
    ? "Every Sagax port answered health checks from another process — likely a second copy of the app, or another program on ports 8799–28799. Quit that program, then quit and reopen Sagax."
    : "The background server didn't come up in time — this is usually slow startup, not a port conflict. Quit and reopen Sagax.";
  return (
    "data:text/html;charset=utf-8," +
    encodeURIComponent(
      `<body style="margin:0;display:flex;align-items:center;justify-content:center;height:100vh;background:#070707;color:#fcfcfc;font:15px -apple-system,system-ui"><div style="text-align:center;max-width:360px"><div style="font-size:40px">🐭</div><h2 style="font-weight:600;margin:12px 0 6px">Couldn't start the bot server</h2><p style="color:#fcfcfc99;line-height:1.5">${escapeHtml(reason)} If it keeps happening, check <a target="_blank" rel="noopener" href="${serverLogHref}" style="color:#fcfcfc">${escapeHtml(serverLogPath)}</a>.</p></div></body>`,
    )
  );
}