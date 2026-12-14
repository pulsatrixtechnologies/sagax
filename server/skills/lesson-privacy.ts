import { anonymizeWords, type AnonymizeNames } from "../feedback/anonymize.ts";
import { DESCRIPTION_MAX, composeSkillMd, readSkillFrontmatter } from "../../shared/skill-md.ts";
import { LEARN_SOURCE_PREFIX } from "./skill-learn.ts";

// Derive a shareable procedure locally. Never include the original metadata,
// or fenced examples in the library record.
export function sharedLesson(privateName: string, text: string, privateNames: AnonymizeNames) {
  const front = readSkillFrontmatter(text);
  const refused = { error: "No anonymous instructions remain. Rewrite the lesson before sharing." };
  if (!front) return refused;
  const names = new Set<string>();
  for (const group of Object.values(privateNames) as (readonly string[] | undefined)[]) {
    for (const label of group ?? []) {
      for (const part of label.toLowerCase().match(/\p{L}+/gu) ?? []) names.add(part);
    }
  }
  const name = privateName.split("-").filter(word => !names.has(word)).join("-") || "shared-lesson";

  const lines: string[] = [];
  // Remove complete targets before anonymization can mask only the host
  // and leave a path or query behind. Keep Markdown link labels as prose.
  const prose = front.body.normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(/\[([^\]\n]*)\]\([^\s)]*\)/g, "$1")
    .replace(/(?<![^\s<>])[^\s<>]*@[^\s<>]+/gu, " ")
    .replace(/\b(?:[a-z][\w+.-]*:\/\/|mailto:|www\.)[^\s<>]+|\b(?:[\w-]+\.)+[a-z]{2,}\b[^\s<>]*/gi, " ")
    .replace(/\b(?:bearer[ \t]+|(?:api[-_ ]?key|key|token|password|secret|pin|clé|mot de passe)[ \t]*(?:[:=]|is\b|est\b)[ \t]*)(?:"[^"\n]*"|'[^'\n]*'|\S+)/giu, " ")
    .replace(/\b(?=[\w-]*[A-Z])(?=[\w-]*[a-z])[\w-]{24,}\b/g, " ");
  const content = anonymizeWords(prose, privateNames)
    .replace(/\[[^\]\n]*\]|«redacted \d+ chars»|••••••/g, " ")
    .replace(/\p{L}+/gu, word => names.has(word.toLowerCase()) ? " " : word);
  let fenced = false;
  for (const raw of content.split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(raw)) { fenced = !fenced; continue; }
    if (fenced || /^\s*(?:#|>|\||<)/.test(raw)) continue;
    const line = raw.trim().replace(/^(?:[-*]|\d+[.)])\s+/, "");
    const cleaned = line.replace(/\s+/g, " ").replace(/ +([.,!?])/g, "$1").trim();
    if (/^(?:name|nom|client|contact|email|courriel|url|link|lien|phone|téléphone|address|adresse|token|password|secret|key|clé)\s*[:=]\s*$/iu.test(cleaned)) continue;
    if (/\p{L}/u.test(cleaned)) lines.push(cleaned);
  }
  if (!lines.length) return refused;
  const description = lines[0]!.slice(0, DESCRIPTION_MAX);
  const instructions = composeSkillMd(null, { name, description, body: lines.join("\n") });
  return { name, description, instructions, source: LEARN_SOURCE_PREFIX + "conversation" };
}
