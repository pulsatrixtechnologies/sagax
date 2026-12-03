import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { setLocale } from "@/lib/i18n";
import { addressPreview, ConnectionDetail } from "./ConnectionDetail";

describe("connection address preview", () => {
  it.each([
    ["abcdefghij", "abcd…hij"],
    ["abcdefghijklmnop", "abcd…nop"],
  ])("keeps a hidden gap in a %s value", (value, expected) => {
    const preview = addressPreview(value);

    expect(preview).toBe(expected);
    expect(preview.replace("…", "")).not.toBe(value);
  });
});

describe("an address row's words", () => {
  it("are in the app's language, in English and in French", () => {
    const row = () => renderToStaticMarkup(createElement(ConnectionDetail, { label: "Wi-Fi", value: "192.168.1.24:8790" }));
    setLocale("en");
    expect(row()).toContain(">Reveal</button>");
    expect(row()).toContain('aria-label="Copy Wi-Fi"');
    setLocale("fr");
    expect(row()).toContain(">Afficher</button>");
    expect(row()).toContain('aria-label="Copier Wi-Fi"');
    expect(row()).not.toMatch(/Reveal|Hide|Copy/);
    setLocale("en");
  });
});
