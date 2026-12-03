import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { McpServers } from "../McpServersPanel";
import { CustomConnectorPage } from "./CustomConnectorPage";

it("keeps the connector fields on the outline field's 20px line", () => {
  const mcp = { editing: null, error: null } as McpServers;
  const html = renderToStaticMarkup(createElement(CustomConnectorPage, { mcp, onBack: () => {} }));
  const fields = html.match(/<input[^>]*>/g) ?? [];
  expect(fields.length).toBeGreaterThan(1);
  for (const field of fields) {
    expect(field).toMatch(/class="[^"]*\btext-\[13px\] leading-5 /);
  }
});
