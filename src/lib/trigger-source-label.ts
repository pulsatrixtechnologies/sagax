// A typed trigger source in words, shared by the Webhooks page and the folder lists.
import { t } from "@/lib/i18n";
import { TRIGGER_SOURCES, type TriggerSourceType } from "../../shared/trigger-sources";

/** The source's name: a brand as written, or for bot email (2026-10-21)
 * and bot phone (2026-10-26) the translated "Bot email" and "Bot phone". */
export function typedSourceLabel(type: TriggerSourceType): string {
  if (type === "botmail") return t("triggers.source.botmail");
  if (type === "telephony") return t("triggers.source.telephony");
  if (type === "perspicax") return t("triggers.source.perspicax");
  return TRIGGER_SOURCES[type].label;
}
