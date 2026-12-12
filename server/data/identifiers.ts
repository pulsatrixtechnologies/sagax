import { DATA_RESULTS_SCHEMA } from "../../shared/data-surface.ts";

export const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`;
export const quoteLiteral = (value: string) => `'${value.replace(/'/g, "''")}'`;

/** A relation expression for a result table in DATA_RESULTS_SCHEMA. */
export const resultRelation = (name: string) => `${DATA_RESULTS_SCHEMA}.${quoteIdent(name)}`;

/** A table reference, not a SQL expression. Quoted parts keep their exact spaces and doubled quotes. */
export function tableIdentifierParts(input: string): string[] | null {
  const text = input.trim();
  const parts: string[] = [];
  let at = 0;
  while (at < text.length && parts.length < 3) {
    while (/\s/.test(text[at] ?? "")) at++;
    let part = "";
    if (text[at] === '"') {
      at++;
      let closed = false;
      while (at < text.length) {
        const char = text[at++]!;
        if (char !== '"') part += char;
        else if (text[at] === '"') { part += '"'; at++; }
        else { closed = true; break; }
      }
      if (!closed || !part) return null;
    } else {
      const match = /^[\p{L}_][\p{L}\p{M}\p{N}_$]*/u.exec(text.slice(at));
      if (!match) return null;
      part = match[0];
      at += part.length;
    }
    parts.push(part);
    while (/\s/.test(text[at] ?? "")) at++;
    if (at === text.length) return parts;
    if (text[at++] !== "." || at === text.length) return null;
  }
  return null;
}

/** A table name from a file or sheet name: lowercase letters, digits and
 * underscores, starting with a letter, at most 63 characters. */
export function tableNameFrom(stem: string): string {
  let name = stem.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 63);
  if (!name) name = "data";
  if (!/^[a-z_]/.test(name)) name = `t_${name}`.slice(0, 63);
  return name;
}
