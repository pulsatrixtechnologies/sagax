// SKILL.md reading shared by the server skill store, the package format and
// the renderer. Pure text only: no filesystem, no Node globals, so the same
// rules validate a skill wherever it is read (server/skills/skills.ts re-exports
// these under their historical names).

/** Spec rule: lowercase alphanumerics with single hyphens, 1-64 chars,
 * folder name must equal it. The regex IS the traversal gate — no dots, no
 * slashes, no way to name a skill "..". */
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SKILL_NAME_MAX = 64;
export const DESCRIPTION_MAX = 1024;
/** A skill version string (`metadata.version` or a top-level `version`) fits this. */
export const SKILL_VERSION_MAX = 64;
/** One SKILL.md may be at most this large; the spec recommends <5k tokens. */
export const SKILL_FILE_MAX_BYTES = 256 * 1024;

export function isSkillName(name: string): boolean {
  return name.length >= 1 && name.length <= SKILL_NAME_MAX && SKILL_NAME.test(name);
}

export interface ParsedSkill {
  disableModelInvocation?: true;
  name: string;
  description: string;
  /** Optional version from `metadata.version` (Agent Skills spec) or a top-level `version`. */
  version?: string;
  license?: string;
  compatibility?: string;
  /** Optional comma-separated frontmatter tags, normalized for browsing. */
  tags?: string[];
  body: string;
}

/** Browsing tags: lowercase slug-ish words, short enough for chip rows. */
const TAG_PATTERN = /^[a-z0-9][a-z0-9-]{0,23}$/;
export const SKILL_TAGS_MAX = 8;

export function parseSkillTags(raw: string | undefined): string[] | undefined {
  if (!raw) return undefined;
  const tags = [...new Set(
    raw.split(",").map((tag) => tag.trim().toLowerCase()).filter((tag) => TAG_PATTERN.test(tag)),
  )].slice(0, SKILL_TAGS_MAX);
  return tags.length > 0 ? tags : undefined;
}

export function manualSkill(raw: string): boolean {
  return manualFlag(readSkillFrontmatter(raw)?.fields);
}

function manualFlag(fields?: Record<string, string>): boolean {
  return /^(true|yes|1)$/i.test(fields?.["disable-model-invocation"] ?? "");
}

/** A YAML block scalar header: `|` literal or `>` folded, with optional chomp
 * and explicit indent. A field whose value is one of these reads the indented
 * lines below it as its text instead of storing the ">" literally. */
const BLOCK_SCALAR_HEADER = /^([|>])(?:([+-])([1-9])?|([1-9])([+-])?)?(?:[ \t]+#.*)?[ \t]*$/;

function leadingSpaces(line: string): number {
  let n = 0;
  while (n < line.length && line[n] === " ") n += 1;
  return n;
}

/** The indented block below a `|`/`>` header, folded (>) or literal (|), and
 * the line the block ended on. */
function readBlockScalar(lines: readonly string[], startIndex: number, header: RegExpMatchArray): { value: string; nextIndex: number } {
  const style = header[1] as "|" | ">";
  const chomp = (header[2] ?? header[5] ?? "") as "" | "-" | "+";
  const explicitIndent = header[3] ?? header[4];
  let indent: number | null = explicitIndent ? Number(explicitIndent) : null;
  const collected: string[] = [];
  let cursor = startIndex;
  while (cursor + 1 < lines.length) {
    const next = lines[cursor + 1]!;
    if (next.trim() === "") {
      collected.push(next);
      cursor += 1;
      continue;
    }
    const spaces = leadingSpaces(next);
    if (spaces === 0) break;
    if (indent === null) indent = spaces;
    if (spaces < indent) break;
    collected.push(next);
    cursor += 1;
  }
  // Without a content line to set the indent, spaces are all indentation.
  const contentLines = collected.map((line) => {
    const spaces = leadingSpaces(line);
    const blockIndent = indent ?? spaces;
    return spaces >= blockIndent ? line.slice(blockIndent) : "";
  });
  let trailingBlanks = 0;
  while (contentLines.at(-1) === "") {
    contentLines.pop();
    trailingBlanks += 1;
  }
  if (!contentLines.length) return { value: chomp === "+" ? "\n".repeat(trailingBlanks) : "", nextIndex: cursor };
  let text: string;
  if (style === "|") {
    text = contentLines.join("\n");
  } else {
    // Fold one break between ordinary lines. Keep every break next to
    // more-indented text, including a tab after the block indentation.
    let out = "";
    let previous = -1;
    let previousIndented = false;
    for (const [index, line] of contentLines.entries()) {
      if (line === "") continue;
      const indented = /^[ \t]/.test(line);
      const breaks = index - previous - 1;
      if (previous < 0) out += "\n".repeat(breaks);
      else if (previousIndented || indented) out += "\n".repeat(breaks + 1);
      else out += breaks ? "\n".repeat(breaks) : " ";
      out += line;
      previous = index;
      previousIndented = indented;
    }
    text = out;
  }
  if (chomp === "-") return { value: text, nextIndex: cursor };
  if (chomp === "+") return { value: `${text}${"\n".repeat(1 + trailingBlanks)}`, nextIndex: cursor };
  return { value: `${text}\n`, nextIndex: cursor };
}

/** A folded `>` block is text, not a line break: any run of whitespace folds
 * to one space (YAML folds the line breaks; only blank lines keep one). */
function foldToSingleLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** A carriage return inside a double-quoted scalar is written as the two
 * characters `\r`. Read that back as the character. A doubled backslash stays
 * two characters, and every other escape stays as written. */
function decodeCarriageEscape(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const current = value[i]!;
    const next = value[i + 1];
    if (current === "\\" && next === "\\") {
      out += "\\\\";
      i += 1;
      continue;
    }
    if (current === "\\" && next === "r") {
      out += "\r";
      i += 1;
      continue;
    }
    out += current;
  }
  return out;
}

/** Same quote strip as before. A double-quoted value also recovers a carriage
 * return that was escaped so the field could stay on one line. */
function readFrontmatterScalar(raw: string): string {
  const stripped = raw.replace(/^["']|["']$/g, "");
  const trimmed = raw.trim();
  const doubleQuoted = trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"');
  return (doubleQuoted ? decodeCarriageEscape(stripped) : stripped).trim();
}

/** The `key: value` fields of a SKILL.md's frontmatter, keys lowercased; a
 * value written as a block scalar (`>` folded, `|` literal) reads the indented
 * lines below it. `name` stays strictly single-line. Null without a
 * frontmatter block. */
export function readSkillFrontmatter(raw: string): { fields: Record<string, string>; body: string } | null {
  // A byte order mark (Notepad, PowerShell) would hide the opening ---.
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return null;
  const fields: Record<string, string> = {};
  const lines = match[1]!.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const kv = lines[i]!.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1]!.toLowerCase();
    const rest = kv[2]!;
    if (key !== "name" && key !== "disable-model-invocation") {
      const blockHeader = rest.match(BLOCK_SCALAR_HEADER);
      if (blockHeader) {
        const block = readBlockScalar(lines, i, blockHeader);
        fields[key] = block.value;
        i = block.nextIndex;
        continue;
      }
    }
    fields[key] = readFrontmatterScalar(rest);
  }
  return { fields, body: match[2] ?? "" };
}

/** The `metadata` map of a SKILL.md's frontmatter (a free map in the Agent
 * Skills format): each indented single-line `key: value` under `metadata:`,
 * keys lowercased; a key left empty takes the `- item` lines below it, joined
 * with spaces. Empty without one. Like readSkillFrontmatter, not a YAML engine. */
export function readSkillMetadata(raw: string): Record<string, string> {
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  const block = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  if (block === undefined) return {};
  const unquote = (value: string) => value.trim().replace(/^["']|["']$/g, "").trim();
  const out: Record<string, string> = {};
  let inside = false;
  let indent = -1;
  let listKey: string | undefined;
  for (const line of block.split(/\r?\n/)) {
    if (!inside) {
      inside = /^metadata:\s*$/i.test(line);
      continue;
    }
    const text = line.trim();
    if (!text || text.startsWith("#")) continue;
    const depth = line.length - line.trimStart().length;
    if (depth === 0) break;
    const item = text.match(/^-\s+(.*)$/);
    if (item) {
      if (listKey) out[listKey] = [out[listKey], unquote(item[1]!)].filter(Boolean).join(" ");
      continue;
    }
    const kv = text.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (!kv) continue;
    if (indent < 0) indent = depth;
    if (depth !== indent) continue;
    const key = kv[1]!.toLowerCase();
    out[key] = unquote(kv[2]!);
    listKey = out[key] ? undefined : key;
  }
  return out;
}

/** Minimal frontmatter reader for the two required keys plus the two we
 * display. Deliberately not a YAML engine: values are single-line strings in
 * every skill the spec's own examples show, and a parser that cannot
 * evaluate anchors or tags cannot be surprised by them. */
export function parseSkillMd(raw: string): ParsedSkill | { error: string } {
  const frontmatter = readSkillFrontmatter(raw);
  if (!frontmatter) return { error: "SKILL.md has no YAML frontmatter (--- block) at the top" };
  const { fields } = frontmatter;
  const name = fields.name ?? "";
  // A description is one line everywhere it is shown or listed, whatever the
  // frontmatter wrote it as (a `>` or `|` block keeps its breaks).
  const description = foldToSingleLine(fields.description ?? "");
  if (!isSkillName(name)) {
    return { error: `frontmatter name ${JSON.stringify(name)} is not a valid skill name (lowercase, hyphens, max ${SKILL_NAME_MAX})` };
  }
  if (!description || description.length > DESCRIPTION_MAX) {
    return { error: `frontmatter description is required and must be at most ${DESCRIPTION_MAX} characters` };
  }
  const rawVersion = (readSkillMetadata(raw).version ?? "").trim() || (fields.version ?? "").trim();
  // A version is shown next to a name: line breaks, NUL, control and direction
  // characters (bidi overrides included) are refused, not just stripped.
  const version =
    rawVersion && rawVersion.length <= SKILL_VERSION_MAX && !/\p{Cc}|\p{Cf}/u.test(rawVersion)
      ? rawVersion
      : undefined;
  return {
    name,
    description,
    ...(version ? { version } : {}),
    ...(manualFlag(fields) ? { disableModelInvocation: true as const } : {}),
    license: fields.license?.trim() || undefined,
    compatibility: fields.compatibility?.trim() || undefined,
    tags: parseSkillTags(fields.tags),
    body: frontmatter.body,
  };
}

/** Exact wording stored by previous releases, also consumed by tools. */
export const skillScanMessages = {
  base64Blob: "contains a long base64-looking blob — a common wrapper for hidden instructions or payloads",
  curlPipeSh: "pipes a download straight into a shell (curl|sh) — never enable without understanding why",
  invisibleUnicode: "contains invisible Unicode characters (zero-width or bidi controls) — text you cannot see",
} as const;

/** Static red flags before a human review. Presence is a warning shown in
 * the review screen, never a silent rejection — the reviewer decides. These
 * are the three patterns the public registry audits actually caught. */
export function scanSkillText(raw: string): string[] {
  const warnings: string[] = [];
  // Encoders commonly wrap at 64 or 76 columns. Require a full continuation line.
  const blob = /[A-Za-z0-9+/]{120,}|[A-Za-z0-9+/]{60,}\r?\n[A-Za-z0-9+/]+={0,2}(?=\r?\n|$)/;
  if (blob.test(raw)) {
    warnings.push(skillScanMessages.base64Blob);
  }
  if (/\b(curl|wget)\b[^\n]{0,200}\|\s*(ba|z|da)?sh\b/.test(raw)) {
    warnings.push(skillScanMessages.curlPipeSh);
  }
  // zero-width and bidi-control characters hide text from the reviewer while
  // the model still reads it — the invisible-instruction trick
  if (/[​-‏‪-‮⁠-⁤﻿]/.test(raw)) {
    warnings.push(skillScanMessages.invisibleUnicode);
  }
  return warnings;
}

/** A SKILL.md with this name, description and instructions. The other
 * frontmatter lines of `previous` (license, tags, compatibility...) are
 * kept as they were; a new skill gets the two required keys only. The
 * description is one line: the reader above takes single-line values. */
export function composeSkillMd(previous: string | null, fields: { name: string; description: string; body: string }): string {
  const description = fields.description.replace(/\s+/g, " ").trim();
  const body = fields.body.replace(/\r\n/g, "\n").trim();
  const kept: string[] = [];
  const match = previous?.replace(/^﻿/, "").match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (match) {
    let dropping = false;
    for (const line of match[1]!.split(/\r?\n/)) {
      const key = line.match(/^([A-Za-z][\w-]*):/)?.[1]?.toLowerCase();
      // an indented line continues the value above: it goes with it
      if (!key && /^\s/.test(line) && dropping) continue;
      dropping = key === "name" || key === "description";
      if (!dropping) kept.push(line);
    }
  }
  return ["---", `name: ${fields.name.trim()}`, `description: ${description}`, ...kept, "---", "", body, ""].join("\n");
}

/** One-line YAML scalar that parseSkillMd reads back unchanged: plain when
 * unambiguous, else double-quoted (from upstream, used by the reference design
 * import, port of #3073). */
export function yamlFrontmatterValue(value: string): string {
  const plain =
    value.length > 0 &&
    value === value.trim() &&
    !/[\n\r]/.test(value) &&
    !value.includes('"') &&
    !/^["'&*!|>%@`]/.test(value) &&
    !/^[-?:](\s|$)/.test(value) &&
    !/^[[\]{}#,]/.test(value) &&
    !value.includes(": ") &&
    !value.endsWith(":") &&
    !value.includes(" #") &&
    !/["']$/.test(value);
  return plain
    ? value
    : `"${value.replace(/(["\\\n])/g, (c) => (c === "\n" ? "\\n" : `\\${c}`)).replace(/\r/g, "\\r")}"`;
}
