/** Where a driver reads a person's own folder of the engine. */
export function engineFolderOf(driver: string, dir: string): { claudeConfigDir: string } | { codexHome: string } | { engineHome: string } {
  return driver === "claudeAgent" ? { claudeConfigDir: dir } : driver === "codex" ? { codexHome: dir } : { engineHome: dir };
}
