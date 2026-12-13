// Open the settings file, and reload it, from the application menu.
// A remote, cloud, or home page is not this computer's file: refuse.
// Never create the file. Never put its contents on screen or in a log.

export function settingsFileMessage(kind, language) {
  const fr = typeof language === "string" && language.toLowerCase().startsWith("fr");
  if (kind === "missing") return fr ? "Le fichier des réglages n'est pas là. Rien n'est créé." : "The settings file is not there. Nothing was created.";
  if (kind === "not-here") return fr ? "Ces réglages sont sur cet ordinateur. Ouvre-les depuis la page locale." : "These settings are on this computer. Open them from the local page.";
  if (kind === "reloaded") return fr ? "Réglages rechargés." : "Settings reloaded.";
  if (kind === "restart") return fr ? "Une partie demande un redémarrage et n'est pas appliquée maintenant." : "Some settings need a restart and were not applied now.";
  return fr ? "Le rechargement a échoué." : "The reload failed.";
}

/** Show a server error only when it is one of our own short sentences. */
export function reloadDialogText(result, language) {
  if (!result || result.ok !== true) {
    const error = typeof result?.error === "string" ? result.error : "";
    if (error === "settings file is missing") return settingsFileMessage("missing", language);
    if (error === "not-here") return settingsFileMessage("not-here", language);
    if (/^not valid JSON at line \d+, column \d+$/.test(error) || /^[\w.]+: that setting is not valid$/.test(error) || error === "that setting is not valid") return error;
    return settingsFileMessage("failed", language);
  }
  if (Array.isArray(result.restart) && result.restart.length > 0) {
    return `${settingsFileMessage("reloaded", language)} ${settingsFileMessage("restart", language)}`;
  }
  return settingsFileMessage("reloaded", language);
}

export function createSettingsFile({ here, file, request, shell, fs }) {
  return {
    async open() {
      if (!here()) return { ok: false, error: "not-here" };
      const path = file();
      if (!fs.existsSync(path)) return { ok: false, error: "missing" };
      const opened = await shell.openPath(path);
      if (opened) await shell.showItemInFolder?.(path);
      return opened ? { ok: false, error: "failed" } : { ok: true };
    },
    async reload() {
      if (!here()) return { ok: false, error: "not-here" };
      return request();
    },
  };
}
