import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { OrgHostToolsNote } from "./OrgHostToolsNote";

it("keeps the default host-tool note at 11.5px with relaxed leading", () => {
  const html = renderToStaticMarkup(createElement(OrgHostToolsNote, {
    instance: { instanceId: "nimbus", displayName: "Nimbus", driverKind: "codexAgent" },
  }));
  expect(html).toContain('class="text-[11.5px]/relaxed text-ink-tertiary"');
});
