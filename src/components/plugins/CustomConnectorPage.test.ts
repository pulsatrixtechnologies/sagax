import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { McpServers } from "../McpServersPanel";
import { CustomConnectorPage } from "./CustomConnectorPage";

// [M-20261211-003, D-20261206-088] the reference's form reads its fields in 14px (was 13px): same 20px line
it("keeps the connector fields on the outline field's 20px line", () => {
  const mcp = { editing: null, error: null } as McpServers;
  const html = renderToStaticMarkup(createElement(CustomConnectorPage, { mcp, onBack: () => {} }));
  const fields = html.match(/<input[^>]*>/g) ?? [];
  expect(fields.length).toBeGreaterThan(1);
  for (const field of fields) {
    expect(field).toMatch(/class="[^"]*\btext-\[14px\] leading-5\b/);
  }
});
