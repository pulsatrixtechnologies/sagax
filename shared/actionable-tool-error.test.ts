import { describe, expect, it } from "vitest";
import {
  closestToolNames,
  editDistance,
  formatActionableToolError,
  missingFieldsError,
  schemaProblemsError,
  unknownToolError,
} from "./actionable-tool-error.ts";

describe("editDistance / closestToolNames", () => {
  it("scores exact and near names", () => {
    expect(editDistance("web_search", "web_search")).toBe(0);
    expect(editDistance("web_searh", "web_search")).toBe(1);
    expect(closestToolNames("web_searh", ["sagax_web_search", "memory_update", "web_search"])).toEqual([
      "web_search",
      "sagax_web_search",
    ]);
    expect(closestToolNames("web_searh", ["sagax_web_search", "memory_update"])).toEqual(["sagax_web_search"]);
    expect(closestToolNames("zzzz", ["memory_update", "ask_bot"])).toEqual([]);
  });
});

describe("formatActionableToolError", () => {
  it("keeps a stable JSON shape the model can act on", () => {
    expect(JSON.parse(formatActionableToolError({
      problem: "sagax_web_search needs query.",
      missing: ["query"],
      allowed: { query: "what to search for" },
      next: 'Nothing was run. Call sagax_web_search again with {"query":"what to search for"}.',
    }))).toEqual({
      problem: "sagax_web_search needs query.",
      missing: ["query"],
      allowed: { query: "what to search for" },
      next: 'Nothing was run. Call sagax_web_search again with {"query":"what to search for"}.',
    });
  });
});

describe("missingFieldsError", () => {
  it("names the field and the retry call", () => {
    const text = missingFieldsError("sagax_web_search", ["query"], {
      hints: { query: "what to search for" },
      input: "{ query: string; count?: integer }",
    });
    const body = JSON.parse(text);
    expect(body.problem).toContain("query");
    expect(body.missing).toEqual(["query"]);
    expect(body.input).toContain("query");
    expect(body.next).toContain("sagax_web_search");
    expect(body.next).toContain("Nothing was run");
  });
});

describe("unknownToolError", () => {
  it("suggests close names when the catalog has them", () => {
    const body = JSON.parse(unknownToolError("web_searh", {
      known: ["sagax_web_search", "memory_update", "ask_bot"],
    }));
    expect(body.problem).toContain("web_searh");
    expect(body.closeNames).toContain("sagax_web_search");
    expect(body.next).toContain("Nothing was run");
    expect(body.next).toContain("sagax_web_search");
  });

  it("falls back to howToFind when nothing is close", () => {
    const body = JSON.parse(unknownToolError("teleport_payment", {
      known: ["memory_update"],
      howToFind: "Find tool names with search_tools.",
    }));
    expect(body.closeNames).toBeUndefined();
    expect(body.next).toContain("search_tools");
  });
});

describe("schemaProblemsError", () => {
  it("carries problems, input and next", () => {
    const body = JSON.parse(schemaProblemsError("payments_list", ["must have required property 'company_id'"], {
      input: "{ company_id: string }",
    }));
    expect(body.problems[0]).toContain("company_id");
    expect(body.input).toContain("company_id");
    expect(body.next).toContain("payments_list");
  });
});
