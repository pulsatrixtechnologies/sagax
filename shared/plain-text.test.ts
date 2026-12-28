import { describe, expect, it } from "vitest";
import { clipAtWord, markdownToPlainText, plainPreviewLine } from "./plain-text.ts";

// The push a bot sent on 2026-11-08: a table under two sentences.
const CAPTURE_MARKDOWN = [
  "Cinq messages de Nova, tous dépassés. Rien à trancher.",
  "",
  "| Champ | Valeur |",
  "| --- | --- |",
  "| Source | Nova, 5 messages, tours expirés |",
].join("\n");
// What the phone showed: the same body after the old summarize flattened it.
const CAPTURE_FLATTENED = "Cinq messages de Nova, tous dépassés. Rien à trancher. | Champ | Valeur | | --- | --- | | Source | Nova, 5 messages, tours expirés...";

describe("markdownToPlainText", () => {
  it("reads the reported table as key : value, header gone", () => {
    expect(markdownToPlainText(CAPTURE_MARKDOWN)).toBe("Cinq messages de Nova, tous dépassés. Rien à trancher. Source : Nova, 5 messages, tours expirés");
  });

  it("reads the same table already flattened onto one line (older server, clipped body)", () => {
    expect(markdownToPlainText(CAPTURE_FLATTENED)).toBe("Cinq messages de Nova, tous dépassés. Rien à trancher. Source : Nova, 5 messages, tours expirés...");
  });

  it.each([
    ["**Gras** et __aussi__ et *italique*", "Gras et aussi et italique"],
    ["Voir [le billet](https://example.com/t/1) maintenant", "Voir le billet maintenant"],
    ["## Résumé\nTout est vert.", "Résumé Tout est vert."],
    ["- un\n- deux\n1. trois\n- [x] fait", "un deux trois fait"],
    ["> cité", "cité"],
    ["| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |\n| 4 | | 6 |", "1 : 2, 3; 4 : 6"],
    ["avant | x | y | | --- | --- | | k1 | v1 | | k2 | v2 | après", "avant k1 : v1; k2 : v2 après"],
    ["Lance `pnpm test` puis lis.", "Lance pnpm test puis lis."],
    ["snake_case et 2 * 3 restent", "snake_case et 2 * 3 restent"],
  ])("reads %j as %j", (input, expected) => {
    expect(markdownToPlainText(input)).toBe(expected);
  });

  it("keeps a code block's code by default and drops it for a banner", () => {
    const text = "Correctif :\n```ts\nconst a = 1;\n```\nC'est fait.";
    expect(markdownToPlainText(text)).toBe("Correctif : const a = 1; C'est fait.");
    expect(markdownToPlainText(text, { dropCode: true })).toBe("Correctif : C'est fait.");
  });

  it("drops a rich fence the caller names", () => {
    expect(markdownToPlainText("Voici.\n```widget\n<div>x</div>\n```", { isRichFence: (info) => info.trim() === "widget" })).toBe("Voici.");
  });

  // An empty fence is the opener and its closer on the next line. The closer
  // is not code, and the sentence after it is what a list shows.
  it.each([
    ["```\n```\nThe answer is 42", "The answer is 42"],
    ["```\n```", ""],
    ["```ts\n```\n**See** [report](https://example.com/report).", "See report."],
    ["before\r\n~~~js\r\n  ~~~~\r\n_after_", "before after"],
    ["~~~\n~~~\n**between**\n~~~\n**literal**\n~~~", "between **literal**"],
    ["````\n```\n**literal**\n````\n**after**", "``` **literal** after"],
  ])("closes an empty fence before the next line in %j", (input, expected) => {
    expect(markdownToPlainText(input)).toBe(expected);
  });
});

describe("clipAtWord", () => {
  it("never cuts a word in half when a boundary is near", () => {
    expect(clipAtWord("Cinq messages de Nova, tous dépassés", 20)).toBe("Cinq messages de…");
  });
  it("keeps a short line whole", () => {
    expect(clipAtWord("  court  ", 20)).toBe("court");
  });
  it("cuts a single long word when there is no boundary", () => {
    expect(clipAtWord("abcdefghijklmnopqrstuvwxyz", 10)).toBe("abcdefghi…");
  });
});

describe("plainPreviewLine", () => {
  it("strips, flattens and clips the reported body for a banner", () => {
    const line = plainPreviewLine(CAPTURE_MARKDOWN, 140);
    expect(line).not.toMatch(/\||---|\*\*/);
    expect(line).toContain("Source : Nova");
  });

  it("keeps the sentence after an empty code block", () => {
    expect(plainPreviewLine("```\n```\nThe answer is 42", 80)).toBe("The answer is 42");
  });
});

describe("a table flattened on a line of its own", () => {
  it("reads its body rows, never its header and separator as cells", () => {
    expect(markdownToPlainText("| a | b | | --- | --- | | x | y |")).toBe("x : y");
    expect(markdownToPlainText("**Publier ?**\n| a | b | | --- | --- | | x | y |")).toBe("Publier ? x : y");
  });
  it("counts a column centred with one dash", () => {
    expect(markdownToPlainText("Le budget : | Poste | Montant | Note | | --- | ---: | :-: | | Loyer | 1200 | a | | Logiciels | 340"))
      .toBe("Le budget : Loyer : 1200, a; Logiciels : 340");
  });
});

describe("replaceAttachmentTags", () => {
  const fr = { image: "Image", gif: "GIF", file: "Fichier" };
  it("uses the given labels for push and notification previews", () => {
    expect(markdownToPlainText('<attached-file path="/data/u/r.pdf" name="r.pdf" />', { attachmentLabels: fr })).toBe("Fichier");
    expect(markdownToPlainText('Voici <attached-image path="/data/u/a.png" />', { attachmentLabels: fr })).toBe("Voici Image");
  });
  it("defaults to English", () => {
    expect(plainPreviewLine('<attached-image path="/data/.openmaus/a.png" name="a.png" />', 80)).toBe("Image");
  });
});

it.each([
  ["Try ``**sky** ` blue`` now", "Try **sky** ` blue now"],
  ["Read `x `` y` then ``z``", "Read x `` y then z"],
  ["Try ``x `\n~~~\n**blue**\n~~~\ny``", "Try x ` **blue** y"],
  ["Keep ``\uE0020\uE003 and `v` here``", "Keep \uE0020\uE003 and `v` here"],
])("preserves literal markup inside matching code delimiters in %s", (source, expected) => {
  expect(markdownToPlainText(source)).toBe(expected);
});
