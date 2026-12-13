import { skillScanMessages } from "../../shared/skill-md";
import { t } from "./i18n";

/** A folder finding may have a path containing colons. Match only an exact known suffix. */
export function skillScanWarningText(stored: string): string {
  for (const key of Object.keys(skillScanMessages) as (keyof typeof skillScanMessages)[]) {
    const message = skillScanMessages[key];
    if (stored === message || stored.endsWith(": " + message)) {
      return stored.slice(0, -message.length) + t(`skills.scanWarning.${key}`);
    }
  }
  return stored;
}
