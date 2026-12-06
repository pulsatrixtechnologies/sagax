import { describe, expect, it } from "vitest";

import { filterCustomModels, partitionCustomModels, suggestedModels } from "./custom-models";

const rows = [
  { id: "demoloop::demo-loaded-chat", label: "demo-loaded-chat (Demo server)", loaded: true },
  { id: "demoloop::Demo-5.2-standard", label: "Demo-5.2-standard (Demo server)" },
  { id: "ollama::demo-chat:latest", label: "demo-chat:latest (Ollama)" },
];

describe("filterCustomModels", () => {
  it("matches the visible label or the encoded host id", () => {
    expect(filterCustomModels(rows, "loaded").map((row) => row.id)).toEqual(["demoloop::demo-loaded-chat"]);
    expect(filterCustomModels(rows, "OLLAMA").map((row) => row.id)).toEqual(["ollama::demo-chat:latest"]);
    expect(filterCustomModels(rows, "demoloop").map((row) => row.id)).toEqual([
      "demoloop::demo-loaded-chat",
      "demoloop::Demo-5.2-standard",
    ]);
  });

  it("treats blank search as no filter", () => {
    expect(filterCustomModels(rows, "  ")).toEqual(rows);
  });
});

describe("partitionCustomModels", () => {
  it("pins loaded models first and keeps relative order", () => {
    expect(partitionCustomModels(rows)).toEqual({
      pinned: [rows[0]],
      rest: [rows[1], rows[2]],
    });
  });

  it("skips the divider groups when nothing is loaded", () => {
    expect(partitionCustomModels(rows.filter((row) => !row.loaded))).toEqual({
      pinned: [],
      rest: [rows[1], rows[2]],
    });
  });
});

describe("suggestedModels", () => {
  it("pins the active and default models before filling from catalog order", () => {
    const options = ["a", "b", "c", "d", "e", "f"].map((id) => ({ id }));
    expect(suggestedModels(options, "b", "f", 4).map((option) => option.id)).toEqual(["f", "b", "a", "c"]);
  });

  it("does not duplicate a current default", () => {
    const options = ["a", "b", "c"].map((id) => ({ id }));
    expect(suggestedModels(options, "b", "b", 3).map((option) => option.id)).toEqual(["b", "a", "c"]);
  });
});
