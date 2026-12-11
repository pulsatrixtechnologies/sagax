/**
 * Utilities for formatting and inspecting source code blocks rendered in chat.
 * Provides language display normalization, accurate line counting, and line count formatting.
 */

import { activeLocale, t } from "./i18n";

/** FNV-1a as base 36. One hash for the highlight cache and the diagram cache. */
export function hash(value: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** Known language identifier mappings for user-friendly display labels. */
const KNOWN_LANGUAGES: Record<string, string> = {
  // JavaScript & TypeScript
  js: "JavaScript",
  javascript: "JavaScript",
  jsx: "JavaScript (JSX)",
  ts: "TypeScript",
  typescript: "TypeScript",
  tsx: "TypeScript (TSX)",
  node: "Node.js",

  // Web & Styling
  html: "HTML",
  htm: "HTML",
  css: "CSS",
  scss: "SCSS",
  sass: "Sass",
  less: "Less",
  json: "JSON",
  jsonc: "JSON",
  json5: "JSON5",
  xml: "XML",
  svg: "SVG",
  md: "Markdown",
  markdown: "Markdown",
  mdx: "MDX",
  yaml: "YAML",
  yml: "YAML",
  toml: "TOML",

  // Shell & Scripts
  sh: "Bash",
  bash: "Bash",
  zsh: "Bash",
  shell: "Shell",
  ps1: "PowerShell",
  powershell: "PowerShell",
  fish: "Fish",

  // Systems & General Purpose Languages
  c: "C",
  cpp: "C++",
  "c++": "C++",
  cc: "C++",
  cxx: "C++",
  cs: "C#",
  csharp: "C#",
  "c#": "C#",
  rs: "Rust",
  rust: "Rust",
  go: "Go",
  golang: "Go",
  py: "Python",
  python: "Python",
  rb: "Ruby",
  ruby: "Ruby",
  php: "PHP",
  java: "Java",
  kt: "Kotlin",
  kotlin: "Kotlin",
  swift: "Swift",
  dart: "Dart",
  r: "R",
  lua: "Lua",

  // Query & Data
  sql: "SQL",
  graphql: "GraphQL",
  gql: "GraphQL",
  proto: "Protobuf",
  protobuf: "Protobuf",

  // Dev & Infra
  docker: "Dockerfile",
  dockerfile: "Dockerfile",
  makefile: "Makefile",
  make: "Makefile",
  diff: "Diff",
  wasm: "WebAssembly",
};

/**
 * Returns a human-friendly display label for a code block language identifier.
 *
 * @param lang - Raw language identifier from markdown fence (e.g. "ts", "py", "sh").
 * @returns Normalized language name (e.g. "TypeScript", "Python", "Bash"), or "Code" if unspecified.
 *
 * @example
 * ```ts
 * getLanguageDisplayName("ts"); // "TypeScript"
 * getLanguageDisplayName("py"); // "Python"
 * getLanguageDisplayName("");   // "Code"
 * ```
 */
export function getLanguageDisplayName(lang?: string | null): string {
  if (!lang || !lang.trim()) {
    return "Code";
  }

  const normalized = lang.trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(KNOWN_LANGUAGES, normalized)) {
    return KNOWN_LANGUAGES[normalized] ?? normalized;
  }

  // Fallback: capitalize first character if unknown (e.g. "zig" -> "Zig")
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

/**
 * Counts rendered lines, including deliberate trailing blank lines.
 * ChatMarkdown already removes the newline added by the Markdown renderer.
 *
 * @param code - Raw source code string.
 * @returns Total number of lines (0 if empty, >= 1 otherwise).
 *
 * @example
 * ```ts
 * countLines("console.log(1);"); // 1
 * countLines("a\nb\n");          // 3
 * countLines("");                // 0
 * ```
 */
export function countLines(code?: string | null): number {
  if (!code) {
    return 0;
  }

  return code.split(/\r\n|\r|\n/).length;
}

/**
 * A code block's line count in the active language, by its plural rule
 * (French: 0 and 1 use the singular form).
 *
 * @example
 * ```ts
 * formatLineCount(1);  // "1 line", "1 ligne"
 * formatLineCount(15); // "15 lines", "15 lignes"
 * ```
 */
export function formatLineCount(count: number): string {
  let one = count === 1;
  try {
    one = new Intl.PluralRules(activeLocale()).select(count) === "one";
  } catch {
    /* an unknown locale keeps the English rule */
  }
  return one ? t("rich.code.linesOne", { count }) : t("rich.code.lines", { count });
}

/** Known file extension mappings for language identifiers. */
const KNOWN_EXTENSIONS: Record<string, string> = {
  // JavaScript & TypeScript
  js: "js",
  javascript: "js",
  jsx: "jsx",
  ts: "ts",
  typescript: "ts",
  tsx: "tsx",
  node: "js",

  // Web & Styling
  html: "html",
  htm: "html",
  css: "css",
  scss: "scss",
  sass: "sass",
  less: "less",
  json: "json",
  jsonc: "json",
  json5: "json5",
  xml: "xml",
  svg: "svg",
  md: "md",
  markdown: "md",
  mdx: "mdx",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",

  // Shell & Scripts
  sh: "sh",
  bash: "sh",
  zsh: "zsh",
  shell: "sh",
  ps1: "ps1",
  powershell: "ps1",
  fish: "fish",

  // Systems & General Purpose
  c: "c",
  cpp: "cpp",
  "c++": "cpp",
  cc: "cpp",
  cxx: "cpp",
  cs: "cs",
  csharp: "cs",
  "c#": "cs",
  rs: "rs",
  rust: "rs",
  go: "go",
  golang: "go",
  py: "py",
  python: "py",
  rb: "rb",
  ruby: "rb",
  php: "php",
  java: "java",
  kt: "kt",
  kotlin: "kt",
  swift: "swift",
  dart: "dart",
  r: "r",
  lua: "lua",

  // Query & Data
  sql: "sql",
  graphql: "graphql",
  gql: "graphql",
  proto: "proto",
  protobuf: "proto",

  // Dev & Infra
  docker: "dockerfile",
  dockerfile: "dockerfile",
  makefile: "makefile",
  make: "makefile",
  diff: "diff",
  wasm: "wasm",
};

/**
 * Resolves the appropriate file extension for a code block language identifier.
 *
 * @param lang - Raw language identifier from markdown fence (e.g. "ts", "python", "sh").
 * @returns File extension without leading dot (e.g. "ts", "py", "sh"), defaulting to "txt" if unknown or omitted.
 *
 * @example
 * ```ts
 * getCodeFileExtension("python"); // "py"
 * getCodeFileExtension("ts");     // "ts"
 * getCodeFileExtension("");       // "txt"
 * ```
 */
export function getCodeFileExtension(lang?: string | null): string {
  if (!lang || !lang.trim()) {
    return "txt";
  }

  const normalized = lang.trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(KNOWN_EXTENSIONS, normalized)) {
    return KNOWN_EXTENSIONS[normalized] ?? "txt";
  }

  // If identifier is simple alphanumeric and short (<= 8 chars), use it directly
  if (/^[a-z0-9_-]{1,8}$/.test(normalized)) {
    return normalized;
  }

  return "txt";
}

/**
 * Returns a clean default filename for saving a code snippet based on its language.
 *
 * @param lang - Raw language identifier from markdown fence.
 * @returns Default filename such as "snippet.py" or "snippet.ts".
 *
 * @example
 * ```ts
 * getSnippetFileName("python"); // "snippet.py"
 * getSnippetFileName("ts");     // "snippet.ts"
 * getSnippetFileName(null);     // "snippet.txt"
 * ```
 */
export function getSnippetFileName(lang?: string | null): string {
  const ext = getCodeFileExtension(lang);
  return ext === "dockerfile" || ext === "makefile" ? ext : `snippet.${ext}`;
}

/**
 * Triggers a client-side file download for source code content.
 * Safely handles browser environment checks and cleans up created Object URLs.
 *
 * @param filename - Name of the file to save (e.g. "snippet.py").
 * @param code - Content of the code snippet.
 */
export function downloadSnippetFile(filename: string, code: string): void {
  if (typeof document === "undefined" || typeof URL === "undefined") {
    return;
  }

  const blob = new Blob([code], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  try {
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    // Chromium may consume the Blob after the click task. The browser owns
    // save/cancel feedback; a click is not evidence that the file was saved.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

const FENCE_TITLE = /(?:^|\s)title=(?:"([^"]*)"|'([^']*)'|(\S+))/;
const HIGHLIGHT_GROUP = /\{([0-9,\-\s]+)\}/g;
const MAX_HIGHLIGHT_SPAN = 2000;
const MAX_HIGHLIGHTED_LINES = 400;

function withoutControls(value: string): string {
  let out = "";
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code >= 32 && code !== 127) out += char;
  }
  return out;
}

function cleanFenceTitle(raw: string): string | undefined {
  const cleaned = withoutControls(raw).trim();
  if (!cleaned) return undefined;
  return cleaned.length > 180 ? cleaned.slice(0, 180) : cleaned;
}

/**
 * Whole line index the highlight loop can still step past.
 * Past the safe integer range, `n += 1` stays put and the range never finishes.
 */
function acceptedHighlightLine(raw: string): number | undefined {
  if (!/^\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1) return undefined;
  return n;
}

/** Line numbers named in a fence info string (`{9-12}`, `{1,3-5}`). */
export function parseHighlightedLines(meta: string | null | undefined): number[] {
  if (!meta) return [];
  const lines = new Set<number>();
  HIGHLIGHT_GROUP.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HIGHLIGHT_GROUP.exec(meta))) {
    if (lines.size >= MAX_HIGHLIGHTED_LINES) break;
    for (const part of match[1].split(",")) {
      if (lines.size >= MAX_HIGHLIGHTED_LINES) break;
      const piece = part.trim();
      if (!piece) continue;
      const range = /^(\d+)\s*-\s*(\d+)$/.exec(piece);
      if (range) {
        const start = acceptedHighlightLine(range[1]);
        const end = acceptedHighlightLine(range[2]);
        if (start === undefined || end === undefined) continue;
        const lo = Math.min(start, end);
        const hi = Math.max(start, end);
        if (hi - lo > MAX_HIGHLIGHT_SPAN) continue;
        for (let n = lo; n <= hi && lines.size < MAX_HIGHLIGHTED_LINES; n += 1) lines.add(n);
      } else {
        const n = acceptedHighlightLine(piece);
        if (n !== undefined) lines.add(n);
      }
    }
  }
  return [...lines];
}

/**
 * File name and highlighted lines from a fence info string
 * (`title="refresh-tickets.ts" {9-12}`).
 */
export function parseCodeFenceMeta(meta: string | null | undefined): { title?: string; lines: number[] } {
  if (!meta) return { lines: [] };
  const titleMatch = FENCE_TITLE.exec(meta);
  const title = titleMatch ? cleanFenceTitle(titleMatch[1] ?? titleMatch[2] ?? titleMatch[3] ?? "") : undefined;
  const rest = titleMatch ? `${meta.slice(0, titleMatch.index)} ${meta.slice(titleMatch.index + titleMatch[0].length)}` : meta;
  return { ...(title ? { title } : {}), lines: parseHighlightedLines(rest) };
}

/** Download name from the fence title: the last path segment, else the language's snippet name. */
export function snippetDownloadName(title: string | undefined, lang?: string | null): string {
  if (title) {
    const base = withoutControls(title.split(/[\\/]/).pop() ?? "").trim();
    const safe = base.replace(/^\.+/, "");
    if (safe && safe.length <= 180 && !/[<>:"|?*]/.test(safe)) return safe;
  }
  return getSnippetFileName(lang);
}

interface FenceTree {
  type: string;
  meta?: string | null;
  children?: FenceTree[];
  data?: { hProperties?: Record<string, unknown> };
}

/** Copies `title="…"` and `{9-12}` from a fence onto the code element. */
export function remarkCodeFenceInfo() {
  return (tree: FenceTree) => {
    const visit = (node: FenceTree) => {
      for (const child of node.children ?? []) visit(child);
      if (node.type !== "code" || !node.meta) return;
      const parsed = parseCodeFenceMeta(node.meta);
      if (!parsed.title && parsed.lines.length === 0) return;
      const hProperties: Record<string, unknown> = { ...node.data?.hProperties };
      if (parsed.title) hProperties["data-code-title"] = parsed.title;
      if (parsed.lines.length > 0) hProperties["data-code-highlight"] = parsed.lines.join(",");
      node.data = { ...node.data, hProperties };
    };
    visit(tree);
  };
}

function propString(props: Record<string, unknown> | null | undefined, key: string): string | undefined {
  const value = props?.[key] ?? props?.[key.replace(/-([a-z])/g, (_all, letter: string) => letter.toUpperCase())];
  return typeof value === "string" && value.trim() ? value : undefined;
}

/** Title and highlighted lines carried on the rendered fence element. */
export function codeFenceChrome(props: Record<string, unknown> | null | undefined): { title?: string; highlightedLines: number[] } {
  const title = propString(props, "data-code-title");
  const raw = propString(props, "data-code-highlight");
  const highlightedLines = raw
    ? raw.split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0)
    : [];
  return { ...(title ? { title } : {}), highlightedLines };
}

/**
 * Marks highlighted rows on Shiki HTML, which wraps each line in
 * `<span class="line">`, and puts the line number in the row. HTML without
 * those rows is returned unchanged.
 */
export function decorateCodeLines(html: string, highlighted: readonly number[]): string {
  if (!html.includes('class="line"')) return html;
  const marks = new Set(highlighted);
  let n = 0;
  return html.replace(/<span\b([^>]*\bclass="line"[^>]*)>/g, (_open, attrs: string) => {
    n += 1;
    const next = marks.has(n) ? attrs.replace('class="line"', 'class="line hl"') : attrs;
    const withData = next.includes("data-line=") ? next : ` data-line="${n}"${next}`;
    return `<span${withData}><span class="code-gutter" aria-hidden="true">${n}</span>`;
  });
}
