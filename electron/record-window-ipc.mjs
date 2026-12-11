/** Record-only desktop IPC. Detached chats can ask the trusted main renderer
 * to open a record, without gaining the general artifact-window bridge. */
export function installRecordWindowIpc({
  ipcMain, getMainWindow, entryForSender, fromMainWindow, pageOrigin,
  isRecordWindowArtifactId, chatPrefix, showTimeout,
}) {
  /** A record window's page drew its record (its skeleton while it reads):
   * the window shows now, never blank (D-20261210-023). Only a record window
   * may say so; once painted it shows at once, before that on ready-to-show. */
  function recordDrawn(event) {
    const found = entryForSender(event);
    if (!found || !isRecordWindowArtifactId(found.artifactId)) return false;
    const { entry } = found;
    entry.drawn = true;
    if (entry.painted) entry.reveal?.();
    return true;
  }

  const pendingRecordRelay = new Map();
  let recordRelayId = 0;

  function requestRecordOpen(event, request) {
    const source = entryForSender(event);
    const main = getMainWindow();
    if (!source || !source.artifactId.startsWith(chatPrefix) || !main || main.isDestroyed()) return "refused";
    const frame = event.senderFrame;
    if (!frame || frame !== event.sender.mainFrame || pageOrigin(event) !== source.entry.origin) return "refused";
    if (pageOrigin({ sender: main.webContents }) !== source.entry.origin || !request || typeof request !== "object") return "refused";
    const botId = source.artifactId.slice(chatPrefix.length);
    const id = ++recordRelayId;
    return new Promise((resolve) => {
      const finish = (result) => {
        clearTimeout(timer);
        pendingRecordRelay.delete(id);
        resolve(result);
      };
      const timer = setTimeout(() => finish("refused"), showTimeout);
      pendingRecordRelay.set(id, finish);
      try {
        main.webContents.send("artifact-window:record-open-requested", { id, botId, request });
      } catch {
        finish("refused");
      }
    });
  }

  function finishRecordOpen(event, reply) {
    if (!fromMainWindow(event)) return false;
    const finish = pendingRecordRelay.get(reply?.id);
    if (!finish) return false;
    finish(reply.result === "created" || reply.result === "focused" ? reply.result : "refused");
    return true;
  }

  const clearRecordRelay = () => {
    for (const finish of pendingRecordRelay.values()) finish("refused");
  };

  ipcMain.handle("artifact-window:ready", (event) => recordDrawn(event));
  ipcMain.handle("artifact-window:request-record-open", (event, request) => requestRecordOpen(event, request));
  ipcMain.handle("artifact-window:record-open-result", (event, reply) => finishRecordOpen(event, reply));

  return {
    recordDrawn,
    clear: clearRecordRelay,
    dispose() {
      clearRecordRelay();
      ipcMain.removeHandler("artifact-window:ready");
      ipcMain.removeHandler("artifact-window:request-record-open");
      ipcMain.removeHandler("artifact-window:record-open-result");
    },
  };
}
