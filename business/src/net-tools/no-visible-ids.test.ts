// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright 2026 Pulsatrix Technologies inc. See business/LICENSE and business/ADDITIONAL-PERMISSION.md.
// The owner's rule (2026-10-19), checked for the IT tools card: never an id
// on screen. The core's own screens are checked in src/lib/no-visible-ids.test.ts.
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { containsUuid } from "../../../shared/human-id";
import { setLocale } from "@/lib/i18n";
import { WidgetBody } from "@/components/widget/WidgetBody";
import { netCheckWidget } from "../../shared/net-tools/widget";
import { NET_FIXTURES } from "../../shared/net-tools/fixtures";

/** The text a person sees: markup without tags or attributes. */
function visibleText(element: ReactElement): string {
  return renderToStaticMarkup(element)
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, "\"")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function expectNoUuid(text: string): void {
  expect(containsUuid(text), `a UUID is visible: ${text}`).toBe(false);
}

describe("no UUID on the IT tools card", () => {
  setLocale("en");

  it("an IT tools card names the check and the target, never an id", () => {
    for (const result of Object.values(NET_FIXTURES)) {
      const root = netCheckWidget(result, "en");
      const text = visibleText(createElement(WidgetBody, { root, headed: false }));
      expectNoUuid(text);
      expect(text).toContain("Explain");
      expectNoUuid(String(root.title));
      expectNoUuid(String(root.caption));
    }
  });
});
