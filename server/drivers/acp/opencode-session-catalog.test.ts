import { expect, it } from "vitest";
import { catalogFromOpenCodeSession } from "./opencode-go.ts";

it("keeps the current model's reasoning variants on initial discovery", () => {
  const catalog = catalogFromOpenCodeSession({ configOptions: [
    { id: "model", type: "select", currentValue: "demo/one", options: [
      { value: "demo/one", name: "One" }, { value: "demo/two", name: "Two" },
    ] },
    { id: "effort", type: "select", options: [{ value: "high", name: "High" }, { value: "low", name: "Low" }] },
  ] });
  expect(catalog?.options[0].variants).toEqual([{ id: "high", label: "High" }, { id: "low", label: "Low" }]);
  expect(catalog?.options[1].variants).toBeUndefined();
});
