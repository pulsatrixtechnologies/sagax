// @vitest-environment happy-dom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { activityRowShown, showToolCallRows } from "@/lib/tool-activity-rows";
import type { Message } from "@/state/store";
import { StatusActivityRow } from "./StatusActivityRow";

const viewer = vi.hoisted(() => ({ role: "member" }));
vi.mock("@/state/store-selector", () => ({ useStoreFields: () => ({ config: { viewer } }) }));

it.each([
  ["en", "owner", "Settings > General > Advanced > Bots"],
  ["fr", "owner", "Réglages > Général > Avancé > Bots"],
  ["en", "member", "administrator"],
  ["fr", "member", "administrateur"],
] as const)("shows the room stop with default tool visibility in %s for a %s", (locale, role, hint) => {
  setLocale(locale);
  viewer.role = role;
  const row: Message = { id: "limit", role: "bot", at: 1, kind: "activity",
    tool: { name: "Automatic replies stopped.", roomReplyLimit: 3 } };
  const box = document.createElement("div");
  box.innerHTML = [row].filter(m => activityRowShown(m, showToolCallRows(null)))
    .map(message => renderToStaticMarkup(createElement(StatusActivityRow, { message }))).join("");
  const text = box.querySelector('[role="status"]')?.textContent;
  expect(text).toContain(hint);
  expect(text).toContain("3");
});
