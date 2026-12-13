// Menu actions for the settings file. The file's contents never reach the dialog.
import { createSettingsFile, reloadDialogText } from "./settings-file.mjs";

export function settingsFileMenuActions({ here, file, port, token, header, shell, fs, dialog, language }) {
  const controller = () => createSettingsFile({
    here,
    file,
    request: async () => {
      const response = await fetch(`http://127.0.0.1:${port}/api/config/reload`, {
        method: "POST",
        redirect: "error",
        credentials: "omit",
        headers: { [header]: token() ?? "" },
      });
      const body = await response.json().catch(() => null);
      return body && typeof body === "object" ? body : { ok: false };
    },
    shell,
    fs,
  });
  const show = (result) => dialog.showMessageBox({
    message: reloadDialogText(result, language()),
    type: result?.ok ? "info" : "warning",
  });
  return {
    onOpenSettingsFile() {
      return controller().open().then((result) => {
        if (result.ok) return;
        return show(result.error === "missing" ? { ok: false, error: "settings file is missing" } : { ok: false, error: result.error });
      }).catch(() => show({ ok: false }));
    },
    onReloadSettings() {
      return controller().reload().then(show).catch(() => show({ ok: false }));
    },
  };
}
