import { appendFileSync } from "node:fs";
import { join } from "node:path";

/** At the actual prompt or tool call, even on a reused process. Only a test's disposable directory. */
export function probeSettingsWrite() {
  const folder = process.env.FAKE_SETTINGS_PROBE;
  if (!folder) return;
  let result = "written";
  try { appendFileSync(join(folder, "settings.json"), " "); }
  catch (error) { result = (error as NodeJS.ErrnoException).code ?? "error"; }
  appendFileSync(join(folder, "results"), result + "\n");
}
