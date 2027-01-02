import { describe, expect, it } from "vitest";

import { loadLocale, setLocale } from "@/lib/i18n";
import { BOT_ROLES, botRole, roleProfilePatch } from "./bot-roles";

describe("bot roles", () => {
  it("localizes every role in each picker language without changing names or instructions", async () => {
    const { localeChoices } = await import("@/locales");
    const originals = BOT_ROLES.map(roleProfilePatch);
    try {
      for (const { code } of localeChoices) {
        await loadLocale(code);
        for (const [index, role] of BOT_ROLES.entries()) {
          const original = originals[index]!;
          const patch = roleProfilePatch(role);
          expect(patch).toMatchObject({ name: original.name, soul: original.soul });
          if (code !== "en") {
            expect(patch.description, code + role.id).not.toEqual(original.description);
            expect(patch.title, code + role.id).not.toEqual(original.title);
          }
        }
      }
    } finally { setLocale("en"); }
    expect(BOT_ROLES.map(roleProfilePatch)).toEqual(originals);
  });

  it("are distinct, short, and each has instructions to start from", () => {
    const ids = BOT_ROLES.map((role) => role.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(BOT_ROLES.length).toBeLessThanOrEqual(9);
    for (const role of BOT_ROLES) {
      expect(role.soul.length).toBeGreaterThan(40);
      expect(role.title).not.toBe("");
      expect(role.description.length).toBeLessThanOrEqual(120);
    }
  });

  it("turns a role into the profile patch a blank bot needs", () => {
    const patch = roleProfilePatch(botRole("research")!);
    expect(patch).toMatchObject({ name: "Scout", title: "Researcher" });
    expect(patch.soul).toContain("brief");
    // Presets only set profile content, never routing, tool permissions,
    // connected accounts or schedules — including when browser is unavailable.
    for (const role of BOT_ROLES) {
      expect(Object.keys(roleProfilePatch(role)).sort()).toEqual(["description", "name", "soul", "title"]);
    }
  });
});
