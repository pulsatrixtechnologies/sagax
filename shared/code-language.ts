/** The extension's grammar for the syntax colours (ChatMarkdown's ids). */
export function languageOf(path: string): string {
  const name = path.split("/").at(-1)?.toLowerCase() ?? "";
  if (name === "dockerfile") return "dockerfile";
  if (name === "makefile") return "makefile";
  const ext = name.includes(".") ? name.split(".").at(-1)! : "";
  const map: Record<string, string> = {
    mjs: "javascript", cjs: "javascript", mts: "typescript", cts: "typescript",
    h: "c", hpp: "cpp", hh: "cpp", jsonl: "json", yml: "yaml", zsh: "bash", env: "bash",
  };
  return map[ext] ?? ext;
}

export function codeLanguageLabel(path: string, plainText: string): string {
  const grammar = languageOf(path);
  const names: Record<string, string> = {
    ts: "TypeScript", tsx: "TypeScript (TSX)", typescript: "TypeScript",
    js: "JavaScript", jsx: "JavaScript (JSX)", javascript: "JavaScript",
    py: "Python", rs: "Rust", rb: "Ruby", cs: "C#", cpp: "C++",
    md: "Markdown", mdx: "MDX", json: "JSON", yaml: "YAML",
    html: "HTML", css: "CSS", sql: "SQL", xml: "XML",
  };
  return names[grammar] ?? (grammar ? grammar[0]!.toUpperCase() + grammar.slice(1) : plainText);
}
