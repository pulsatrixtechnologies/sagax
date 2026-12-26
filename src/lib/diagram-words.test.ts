// No word of a diagram is cut in its middle (#10173).
import { describe, expect, it } from "vitest";

import { diagramDrawing } from "./diagram-theme";
import { fitSequence, roomForWords, type Measure } from "./diagram-words";

const px8: Measure = (text) => [...text].filter((char) => char !== "\u2060").length * 8;
const fit = (lines: string[], narrow = true) => fitSequence(["sequenceDiagram", ...lines].join("\n"), narrow, px8)!;
const texts = (source: string) => source.split("\n").slice(1);
/** The width a message gives its block: its longest line and the padding. */
const widthOf = (line: string, padding = 5) => Math.max(...line.slice(line.indexOf(":") + 2).split("<br/>").map((part) => px8(part, 16))) + 2 * padding;

describe("the words of a sequence diagram", () => {
  it("never leaves the wrapping to Mermaid, which cuts a word longer than its line", () => {
    const { config } = diagramDrawing("sequenceDiagram\n  A->>B: Hi", { scheme: "light", fontSize: 14, colors: {}, narrow: true });
    expect(config.sequence).not.toHaveProperty("wrap");
  });

  it("breaks a long text at its spaces only", () => {
    const { source } = fit(["participant R as Représentante commerciale", "participant A", "R->>A: Réapprovisionnement urgent demandé", "Note over A: Vérification indispensable"]);
    expect(texts(source)).toEqual(["participant R as Représentante<br/>commerciale", "participant A", "R->>A: Réapprovisionnement<br/>urgent<br/>demandé", "Note over A: Vérification<br/>indispensable"]);
  });

  it("gives a condition the width of its longest word, through the last thing its block draws", () => {
    const { source } = fit(["opt Verzögerung", "  A->>A: Ok", "end", "A->>B: Ok"]);
    const [, inside, , after] = texts(source);
    // "[Verzögerung] " beside the 50 wide tag
    expect(widthOf(inside!)).toBeGreaterThanOrEqual(14 * 8 + 50);
    expect(inside!.replace(/[\u2060\u00a0]/g, "")).toBe("  A->>A: Ok");
    expect(after).toBe("A->>B: Ok");
  });

  it("counts the condition of every section and of the blocks around", () => {
    const { source } = fit(["alt a", "  A->>B: Un", "else interruption exceptionnelle", "  opt x", "    B->>A: Deux", "  end", "end"]);
    expect(texts(source)[1]).toBe("  A->>B: Un");
    expect(widthOf(texts(source)[4]!)).toBeGreaterThanOrEqual("exceptionnelle] ".length * 8 + 50);
  });

  it("moves two people apart when a note over both ends the block", () => {
    const { sequence } = fit(["alt Zahlungsverzögerung", "  Note over A,B: Ok", "end"]);
    expect(74 + 2 * sequence.actorMargin!).toBeGreaterThanOrEqual("[Zahlungsverzögerung] ".length * 8 + 50);
  });

  it("leaves a wide column's source alone unless a condition would be cut there too", () => {
    const plain = ["alt urgent", "  A->>B: Un message qui est long et reste sur sa ligne", "end"];
    expect(fit(plain, false)).toEqual({ source: ["sequenceDiagram", ...plain].join("\n"), sequence: {} });
    const { source } = fit(["loop Quotidiennement", "  A->>A: Relire", "end"], false);
    expect(widthOf(texts(source)[1]!, 10)).toBeGreaterThanOrEqual("[Quotidiennement] ".length * 8 + 50);
  });

  it("keeps what the source breaks, wraps or hides itself", () => {
    const lines = ["%% a note; to self", "A->>B: One<br/>two words that are long enough", "A->>B: nowrap: a text that must stay on one line", "A->>B: $$x = y$$"];
    expect(texts(fit(lines).source)).toEqual(lines);
    // an entity is not the end of a statement
    expect(texts(fit(["A->>B: a#59; b; B->>A: c"]).source)).toEqual(["A->>B: a#59; b", " B->>A: c"]);
  });

  it("is only for a sequence diagram", () => expect(fitSequence("flowchart LR\n  A-->B", true, px8)).toBeNull());
});

describe("boxes of a set width", () => {
  it("are widened for a word they would cut, and only then", () => {
    expect(roomForWords("architecture-beta\n  service a(server)[Server]", px8)).toBeNull();
    expect(roomForWords("architecture-beta\n  service a(server)[Anwendungsserver]", px8)).toEqual({ architecture: { iconSize: 91 } });
    expect(roomForWords("kanban\n  a[Fait]\n    t[Lire]", px8)).toBeNull();
    expect(roomForWords("kanban\n  a[Fait]\n    t[Qualitätssicherungsmaßnahmen]", px8)).toEqual({ kanban: { sectionWidth: 28 * 8 + 40 } });
    expect(roomForWords("flowchart LR", px8)).toBeNull();
  });
});
