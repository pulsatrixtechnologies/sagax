import { parseArgs, parseToolId, productFor } from "@/lib/approval-describe";
import { formatNumber, t } from "@/lib/i18n";
import type { OptionCardData } from "@/state/store";
import { parseArtifactSource } from "../../shared/artifacts";
import { toolDisplayName } from "../../shared/tool-display-name";
import { factName } from "./approval-fact-name";

function named(name: string, value: string): string {
  return `${t("approval.line.factName", { name })} ${value}`;
}

function setting(value: unknown): string {
  if (typeof value === "boolean") return t(value ? "approvals.yes" : "approvals.no");
  if (Array.isArray(value)) return value.map(setting).join(", ");
  if (value && typeof value === "object") {
    // a name the catalog does not know is the tool's own: a value alone says nothing
    return Object.entries(value).map(([key, item]) => named(factName(key).text, setting(item))).join(", ");
  }
  return String(value);
}

function sourceLabel(value: unknown): string {
  const source = parseArtifactSource(value);
  if (!source.ok) return "";
  if (source.value.kind === "command") return source.value.command;
  const { tool, args } = source.value;
  const label = t("approval.confined.toolData", { tool: toolDisplayName(tool, productFor(parseToolId(tool)).product) });
  const settings = setting(args);
  return settings ? `${label} (${settings})` : label;
}

// Older cards carried only the changes. If their quote was capped, keep
// the original sentence instead of replacing the source with an interval.
function refresh(input: Record<string, unknown>, subtitle: string) {
  const title = String(input.title ?? "");
  const prefix = `${title}: `;
  const offset = input.source && input.interval_seconds != null ? -1 : subtitle.indexOf(prefix);
  const tail = offset < 0 ? "" : subtitle.slice(offset + prefix.length);
  const quoted = tail.match(/^(\{.*\})(?: · (\d+) s)?[\s»”"]*$/s);
  const source = sourceLabel(input.source ?? parseArgs(quoted?.[1]));
  if (!source && subtitle) return undefined;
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
  const context = t(`approval.confined.${card.confinedRequest?.context ?? "received"}`);
  const name = botName?.trim() || t("approval.someone");
  if (kind === "person-message" && typeof input.user === "string" && typeof input.text === "string") {
    const intro = t("approval.confined.toRecipient", { context, name, recipient: input.user });
    const quote = t("approval.confined.quote", { text: input.text });
    return { summary: intro + "\n" + quote, messageStart: intro.length + 1 };
  }
  if (kind === "page-delete") return { summary: t("approval.confined.pageDelete", { context, name, text: String(input.title ?? input.page_id ?? "") }) };
  if (kind !== "page-source") return;
  const text = refresh({ ...parseArgs(card.confinedRequest?.effective), ...input }, card.subtitle ?? "");
  const create = !("page_id" in input);
  return {
    action: create ? t("approval.tool.createPage") : undefined,
    summary: text === undefined ? card.subtitle : t(create ? "approval.confined.pageCreate" : "approval.confined.pageSource", { context, name, text }),
  };
}
