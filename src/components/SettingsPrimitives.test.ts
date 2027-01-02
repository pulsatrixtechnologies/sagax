import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Card, DescribedRow, SettingRow, SettingsGroup, SettingsSurfaceProvider, Switch, SwitchRow } from "./SettingsPrimitives";
import { SettingsSubPageRow } from "./SettingsSubPage";

describe("settings primitives", () => {
  it("bounds the controls of a wrapped row even when the selected bot has a long name", () => {
    const html = renderToStaticMarkup(createElement(DescribedRow, {
      label: "For this bot",
      children: createElement("button", null, "Atlas coordination and development planning"),
    }));
    const controls = html.match(/<div class="([^"]*)"><button>Atlas/)?.[1];
    expect(controls?.split(" ")).toContain("max-w-full");
  });

  it("clips navigation highlights to the rounded group on both settings surfaces", () => {
    for (const surface of ["plain", "bordered"] as const) {
      const html = renderToStaticMarkup(createElement(SettingsSurfaceProvider, {
        surface,
        children: createElement(SettingsGroup, {
          groupId: "navigation",
          children: createElement(SettingsSubPageRow, { bare: true, cardId: "advanced", title: "Advanced", onOpen: () => {} }),
        }),
      }));
      expect(html).toContain("data-settings-subpage-row");
      // Scope clipping to navigation rows so form-only groups can show inline help.
      expect(html).toContain("has-[[data-settings-subpage-row],[data-link-row]]:overflow-clip");
    }
  });

  it("keeps keyboard focus inside both navigation rows and follows the outer card corners", () => {
    const css = readFileSync("src/styles.css", "utf8");
    const rows = "[data-settings-surface] > :is([data-settings-subpage-row], [data-link-row]):focus-within";
    const rule = (selector: string) => css.split(selector)[1]?.split("}")[0];
    for (const [position, edge] of [["nth-child", "top"], ["nth-last-child", "bottom"]]) {
      const corners = rule(`${rows}:${position}(1 of :not(:empty))`);
      expect(corners).toContain(`border-${edge}-left-radius: inherit`);
      expect(corners).toContain(`border-${edge}-right-radius: inherit`);
    }
    const subPage = "[data-settings-surface] [data-settings-subpage-row] > button:focus-visible";
    expect(rule(subPage)).toContain("outline-offset: -2px");
    expect(rule("[data-settings-surface] [data-link-row]:focus-visible")).toContain("outline-offset: -2px");
    expect(css).toContain(`${subPage} {\n  border-radius: inherit;`);
  });

  it("lays out a labeled setting and keeps its status outside the control column", () => {
    const html = renderToStaticMarkup(createElement(SettingRow, {
      title: "Language",
      subtitle: "Choose your app language.",
      children: createElement("select", { "aria-label": "App language" }, createElement("option", null, "English")),
      message: createElement("p", { role: "alert" }, "Could not save"),
    }));
    expect(html).toMatch(/role="group" aria-labelledby="[^"]+"/);
    expect(html).toContain("sm:grid-cols-[minmax(0,1fr)_auto]");
    expect(html).toContain("sm:gap-4");
    expect(html).toContain('aria-label="App language"');
    expect(html).toContain('<p role="alert">Could not save</p>');
    expect(html).not.toContain("bg-card");
  });

  it("keeps the form card surface and native switch semantics", () => {
    const html = renderToStaticMarkup(createElement(Card, {
      title: "Profile",
      children: createElement(Switch, { checked: true, disabled: true, "aria-label": "Analytics" }),
    }));
    expect(html).toContain("rounded-[14px] border-[0.5px] border-border");
    expect(html).not.toContain("bg-card");
    expect(html).toContain('type="button" role="switch" aria-checked="true"');
    expect(html).toContain('aria-label="Analytics"');
    expect(html).toContain('disabled=""');
  });
});

describe("SwitchRow", () => {
  it("is a label around the text and a role=switch button", () => {
    const markup = renderToStaticMarkup(createElement(SwitchRow, { label: "Enable", description: "Help", checked: false, onChange: () => {} }));
    expect(markup.startsWith("<label")).toBe(true);
    expect(markup).toContain('role="switch"');
    expect(markup).toContain('aria-checked="false"');
    expect(markup).toContain("Help");
  });

  it("names the switch by its label alone when a help button sits beside it", () => {
    const withHelp = renderToStaticMarkup(createElement(SwitchRow, { label: "Include pictures", help: "Why", checked: false, onChange: () => {} }));
    expect(withHelp).toMatch(/<button[^>]*aria-label="Include pictures"[^>]*role="switch"/);
    const plain = renderToStaticMarkup(createElement(SwitchRow, { label: "Enable", checked: false, onChange: () => {} }));
    expect(plain).not.toMatch(/<button[^>]*aria-label=[^>]*role="switch"/);
  });

  it("clicking the switch reports the opposite of the current state", () => {
    const onChange = vi.fn();
    const tree = SwitchRow({ label: "Enable", checked: true, onChange }) as any;
    const sw = (Array.isArray(tree.props.children) ? tree.props.children : [tree.props.children]).find((c: any) => c && c.type === Switch);
    sw.props.onClick();
    expect(onChange).toHaveBeenCalledWith(false);
  });
});
