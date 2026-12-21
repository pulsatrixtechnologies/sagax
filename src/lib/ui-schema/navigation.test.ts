import { expect, it } from "vitest";
import { TICKET_TABS } from "../../components/record-window/ticket/TicketWindow";
import { RAIL_PAGES, SETTINGS_SUB_PAGES } from "../settings-sections";
import { ELEMENT_REGISTRY } from "./registry";

function navigation(prefix: string) {
  return ELEMENT_REGISTRY.filter(element => element.id.startsWith(prefix))
    .map(({ id, labelKey }) => [id.slice(prefix.length), labelKey]).sort();
}

it("covers every Settings rail destination and General subpage once", () => {
  expect(navigation("settings.rail.").filter(([id]) => !["search", "changedOnly"].includes(id)))
    .toEqual(RAIL_PAGES.map(id => [id, `settings.section.${id}`]).sort());
  const links = Object.entries(SETTINGS_SUB_PAGES)
    .filter(([id]) => id.startsWith("general."))
    .map(([id, page]) => [id.slice("general.".length), page.titleKey]);
  expect(navigation("settings.general.link:")).toEqual(links.sort());
});

it("covers every ticket window tab once", () => {
  expect(navigation("windows.record.tab:"))
    .toEqual(TICKET_TABS.map(id => [id, `recordWindow.tabs.${id}`]).sort());
});
