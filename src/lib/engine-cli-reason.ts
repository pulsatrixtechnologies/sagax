import type { LocaleKey } from "@/locales";
import { brand } from "@/lib/brand";
import { t } from "@/lib/i18n";
import type { EngineCliReason, EngineCliReasonCode } from "../../shared/engine-cli-reason.ts";

const MESSAGE_KEY: Record<EngineCliReasonCode, LocaleKey> = {
  "cli-not-installed-recheck": "engineCliReason.cliNotInstalledRecheck",
  "cli-not-found": "engineCliReason.cliNotFound",
  "cli-not-executable-recheck": "engineCliReason.cliNotExecutableRecheck",
  "cli-version-timeout": "engineCliReason.cliVersionTimeout",
  "cli-version-check-failed": "engineCliReason.cliVersionCheckFailed",
  "cli-version-empty": "engineCliReason.cliVersionEmpty",
  "cli-version-empty-recheck": "engineCliReason.cliVersionEmptyRecheck",
  "cli-version-permission": "engineCliReason.cliVersionPermission",
  "cli-version-slow": "engineCliReason.cliVersionSlow",
  "cli-version-no-report": "engineCliReason.cliVersionNoReport",
  "cli-test-output-limit": "engineCliReason.cliTestOutputLimit",
  "cli-test-exit-error": "engineCliReason.cliTestExitError",
};

/** An engine's CLI reason in the person's language when the server sent its code, else the server's English text
 * (an older server, or a reason that has no code). */
export function localizedEngineCliReason(text: string, code: EngineCliReason | undefined, appName = brand().name): string {
  const key = code && Object.hasOwn(MESSAGE_KEY, code.code) ? MESSAGE_KEY[code.code] : undefined;
  if (!key) return text;
  const { cli, seconds, kilobytes, exitCode, detail } = code!.params ?? {};
  return t(key, {
    app: appName,
    ...(cli ? { cli } : {}),
    ...(seconds != null ? { seconds } : {}),
    ...(kilobytes != null ? { kilobytes } : {}),
    ...(exitCode != null ? { exitCode } : {}),
    ...(detail ? { detail } : {}),
  });
}
