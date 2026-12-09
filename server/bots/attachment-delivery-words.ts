import type { AttachmentDelivery } from "../../shared/attachment-delivery.ts";
import en from "../../src/locales/en.json" with { type: "json" };
import fr from "../../src/locales/fr.json" with { type: "json" };

export function attachmentDeliveryWords(language: string, state: AttachmentDelivery): string {
  const words = language.startsWith("fr") ? fr : en;
  const template = state.status === "ready" ? words["attach.delivery.ready"]
    : state.status === "failed" ? words["attach.delivery.failed"]
      : state.percent === undefined ? words["attach.delivery.copying"] : words["attach.delivery.percent"];
  const name = state.name.replace(/[\\`*_[\]<>]/g, "\\$&");
  return template.replace(/\{(name|percent)\}/g, (_, key) => key === "name" ? name : String(state.status === "copying" ? state.percent : ""));
}
