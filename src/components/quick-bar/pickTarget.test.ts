// @vitest-environment happy-dom
import { expect, it } from "vitest";
import type { Bot } from "@/state/store";
import { pickMessages } from "./pick-messages";
import { pickTarget } from "./pickTarget";
import fr from "../../locales/fr.json";

it("only resolves the viewer's own normal conversation", () => {
  const session = { viewer: "ada", botId: "wren", threadId: "home" };
  const bot = { id: "wren", ownerUserId: "ada", threadId: "home", tasks: [] } as unknown as Bot;
  const target = (extras: Partial<Bot>, room: string | null = null, viewer = "ada") =>
    pickTarget(session, [{ ...bot, ...extras }], viewer, "account", 1, room, false);
  expect(target({})).toEqual({ ...session, kind: "privateBot", account: "account", revision: 1 });
  expect(target({}, "room")).toBeNull();
  expect(target({}, null, "bea")).toBeNull();
  expect(target({ ownerUserId: "bea" })).toBeNull();
  expect(target({ hidden: true })).toBeNull();
  expect(target({ threadId: "other" })).toBeNull();
});

it("explains both refusals and how to recover", () => {
  expect(fr[pickMessages.secure]).toMatch(/clavier.*texte.*zone.*Quitte le champ/);
  expect(fr[pickMessages.timeout]).toMatch(/temps à répondre.*réessaie/);
});
