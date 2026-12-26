import { parseArgs, parseToolId, productFor } from "@/lib/approval-describe";
import { formatNumber, t } from "@/lib/i18n";
import type { OptionCardData } from "@/state/store";
import { parseArtifactSource } from "../../shared/artifacts";
import { toolDisplayName } from "../../shared/tool-display-name";

function named(name: string, value: string): string {
  return `${t("approval.line.factName", { name })} ${value}`;
}

function setting(value: unknown): string {
  if (typeof value === "boolean") return t(value ? "approvals.yes" : "approvals.no");
  if (Array.isArray(value)) return value.map(setting).join(", ");
  if (value && typeof value === "object") {
    return Object.entries(value).map(([key, item]) => named(key.replace(/[_-]+/g, " "), setting(item))).join(", ");
  }
  return String(value);
}

function sourceLabel(value: unknown): string {
  const source = parseArtifactSource(value);
  if (!source.ok) return "";
  if (source.value.kind === "command") return source.value.command;
  const { tool, args } = source.value;
  const label = toolDisplayName(tool, productFor(parseToolId(tool)).product);
  const settings = setting(args);
  return settings ? `${label} (${settings})` : label;
}

// On an edit only changed fields travel in toolInput. The masked quote also
// carries the effective source and interval, unless the server shortened it.
function refresh(input: Record<string, unknown>, subtitle: string): string {
  const title = String(input.title ?? "");
  const tail = subtitle.slice(subtitle.indexOf(`${title}: `) + title.length + 2);
  const quoted = tail.match(/^(\{.*\})(?: · (\d+) s)?[\s»”"]*$/s);
  const source = sourceLabel(input.source ?? parseArgs(quoted?.[1]));
  const seconds = Number(input.interval_seconds ?? quoted?.[2]);
  const duration = seconds > 0 ? formatNumber(seconds % 60 ? seconds : seconds / 60, {
    style: "unit", unit: seconds % 60 ? "second" : "minute", unitDisplay: "long",
  }) : "";
  const detail = [source, seconds === 60 ? t("approval.confined.minute") : duration && t("approval.confined.every", { duration })].filter(Boolean).join(", ");
  return detail ? named(title, detail) : title;
}

/** Only for the masked view. The original call stays in the disclosure. */
export function confinedWords(card: OptionCardData, botName?: string) {
  const kind = card.confinedRequest?.kind;
  if (!kind) return;
  const input = parseArgs(card.toolInput);
  if (!input) return;
  const name = botName?.trim() || t("approval.someone");
  if (kind === "person-message" && typeof input.user === "string" && typeof input.text === "string") {
    return { summary: t("approval.confined.personMessage", { name, text: named(input.user, input.text) }) };
  }
  if (kind !== "page-source") return;
  const create = !("page_id" in input);
  return {
    action: create ? t("approval.tool.createPage") : undefined,
    summary: t(create ? "approval.confined.pageCreate" : "approval.confined.pageSource", { name, text: refresh(input, card.subtitle ?? "") }),
  };
}
