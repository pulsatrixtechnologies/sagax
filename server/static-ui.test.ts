import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, expect, it } from "vitest";

import { FRAMED_PAGES, WIDGET_PAGE_HEADERS } from "../shared/page-policy.ts";
import { serveStaticUi } from "./static-ui.ts";
import { removeTempDir } from "./testing/cleanup.ts";

const ui = mkdtempSync(join(tmpdir(), "static-ui-"));
for (const page of ["/index.html", "/page-reader.html", ...Object.values(FRAMED_PAGES)]) {
  mkdirSync(dirname(join(ui, page)), { recursive: true });
  writeFileSync(join(ui, page), "<!doctype html>");
}
afterAll(() => removeTempDir(ui));

function headersOf(path: string): Record<string, string> {
  let sent: Record<string, string> = {};
  const res = { writeHead: (_status: number, headers: Record<string, string>) => { sent = headers; }, end: () => undefined };
  expect(serveStaticUi(res as unknown as ServerResponse, ui, path)).toBe(true);
  return sent;
}

it.each(["/", "/index.html", "/page-reader.html", "/any/route"])("lets no page frame %s", (path) => {
  expect(headersOf(path)).toMatchObject({ "content-security-policy": "frame-ancestors 'none'", "x-frame-options": "DENY", "referrer-policy": "no-referrer" });
});

it.each(Object.values(FRAMED_PAGES))("lets the app alone frame %s", (path) => {
  expect(headersOf(path)).toMatchObject({ "content-security-policy": "frame-ancestors 'self'", "x-frame-options": "SAMEORIGIN", "referrer-policy": "no-referrer" });
});

it("lets the widget's page, and no other, open no connection", () => {
  expect(headersOf(FRAMED_PAGES.widget)).toMatchObject(WIDGET_PAGE_HEADERS);
  for (const path of ["/", FRAMED_PAGES.picture, FRAMED_PAGES.diagram]) expect(headersOf(path)).not.toHaveProperty("connection-allowlist");
});
