// A stand-in for a model that never read sagax_help: given only the text of a
// refused card call, it builds the second call from the shape the refusal
// carries (shared/widget-presentations.ts, field `shape`). Tests use it to
// prove that every presentation recovers in one retry.

/** The values the bare names of a template stand for, in a made-up but valid call. */
const FILL: Record<string, unknown> = {
  label: "Option", description: "One line", path: "a.ts", before: "x", after: "y", routineId: "r-1", name: "total", value: "120.00",
  question: "Which one?", options: ["First", "Second"], answer: 0,
  tool: "create_record", what: "a record", where: "the product",
};
const ICONS = ["search", "mail", "chart", "calendar"];

class ShapeReader {
  private at = 0;
  private readonly source: string;
  private readonly sizes: Record<string, number>;
  private readonly icon: string | undefined;
  constructor(source: string, sizes: Record<string, number>, icon: string | undefined) {
    this.source = source;
    this.sizes = sizes;
    this.icon = icon;
  }

  object(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    this.at += 1; // {
    while (this.source[this.at] !== "}") {
      const key = /^[A-Za-z_]\w*/.exec(this.source.slice(this.at))![0];
      this.at += key.length;
      const optional = this.source[this.at] === "?";
      if (optional) this.at += 1;
      const given = this.source[this.at] === ":" ? (this.at += 1, this.value(key)) : key === "icon" ? this.icon : FILL[key];
      if (!optional) out[key] = given;
      if (this.source[this.at] === ",") this.at += 1;
    }
    this.at += 1; // }
    return out;
  }

  private value(key: string): unknown {
    const char = this.source[this.at];
    if (char === '"') {
      const first = /^"([^"]*)"/.exec(this.source.slice(this.at))!;
      this.at += first[0].length;
      while (this.source[this.at] === "|") this.at += /^\|"[^"]*"/.exec(this.source.slice(this.at))![0].length; // "a"|"b": the first
      return first[1];
    }
    if (char === "{") return this.object();
    if (char === "[") {
      this.at += 1;
      const template = this.at;
      const items = Array.from({ length: this.sizes[key] ?? 1 }, (_, n) => {
        this.at = template;
        const item = this.object();
        return typeof item.label === "string" ? { ...item, label: `${item.label} ${n + 1}${key === "cards" ? " more" : ""}` } : item;
      });
      this.at += 1; // ]
      return items;
    }
    throw new Error(`cannot read the shape at: ${this.source.slice(this.at, this.at + 30)}`);
  }
}

/** The call the refusal's shape describes for `presentation`; throws when the refusal carries none. */
export function callFromRefusal(text: string, presentation: string): Record<string, unknown> {
  const marker = text.indexOf(`presentation:"${presentation}"`);
  if (marker < 0) throw new Error(`${presentation}: the refusal carries no shape: ${text}`);
  const start = text.lastIndexOf("{type:", marker);
  // "exactly 3 chips and 2 cards", "1 to 20 fields": how many items a list needs (the least).
  const sizes: Record<string, number> = {};
  for (const [, count, key] of text.matchAll(/(\d+)(?: to \d+)? (\w+)/g)) if (!(key! in sizes)) sizes[key!] = Number(count);
  return new ShapeReader(text.slice(start), sizes, ICONS.find((name) => text.includes(name))).object();
}
