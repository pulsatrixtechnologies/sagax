import type { Message } from "@/state/store";
import { webLinksAsLabels } from "../../shared/plain-text.ts";
import { isOutsideLine, lineAuthorName } from "../../shared/outside-line.ts";
import { t } from "./i18n";
import { peerLine } from "./peer-message";
import { citationPreviewText } from "./citations";

/** The site of a text that is one bare web address and nothing else. */
function linkOnlyHost(text: string): string | null {
  if (!/^https?:\/\/\S+$/i.test(text)) return null;
  try {
    return new URL(text).hostname.replace(/^www\./i, "") || null;
  } catch {
    return null;
  }
}

export function replySnippet(text: string, limit = 160): string {
  const clean = webLinksAsLabels(citationPreviewText(text))
    .replace(
      /<attached-(image|file)\s+path="[^"]*"(?:\s+name="[^"]*")?\s*\/>/g,
      (_tag, kind: "image" | "file") => (kind === "image" ? t("chat.reply.image") : t("chat.reply.file")),
    )
    // read as text, not markup: the excerpt is one muted line
    .replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, "$1")
    .replace(/(\*\*|__)(?=\S)([^\n]*?\S)\1/g, "$2")
    .replace(/(\*{1,3})(?=\S)([^\n]*?\S)\1/g, "$2")
    .replace(/(_{1,3})(?=\S)([^\n]*?\S)\1(?![\p{L}\p{N}])/gu, (match, _marks: string, inner: string, offset: number, whole: string) => {
      if (/[\p{L}\p{N}]$/u.test(whole.slice(0, offset))) return match;
      return inner;
    })
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}|>)\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  // a message that is only an address reads as the site it points to
  const host = linkOnlyHost(clean);
  if (host) return t("chat.reply.link", { host });
  if (clean.length <= limit) return clean;
  return `${clean.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
}
export function replyAuthor(message: Message, fallback?: string): string {
  if (isOutsideLine(message)) return lineAuthorName(message)!;
  if (message.role === "user") return peerLine(message)?.name ?? t("chat.you");
  return message.from?.name ?? fallback ?? t("chat.assistant");
}

/** Escape in the composer drops a reply target, the keyboard twin of the
 * reply strip's x. Not mid IME composition, and not while dictating, where
 * Escape stops the recording instead. */
export function escapeCancelsReply(
  event: { key: string; isComposing?: boolean },
  { replying, recording }: { replying: boolean; recording: boolean },
): boolean {
  return event.key === "Escape" && replying && !recording && !event.isComposing;
}
