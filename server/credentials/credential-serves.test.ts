// #5180: Settings serves view from resolver-shaped deps.
import { describe, expect, it } from "vitest";

import { buildCredentialServesFromDeps, heldFormsFromConfirm } from "./credential-serves.ts";

describe("buildCredentialServesFromDeps (#5180)", () => {
  it("assembles the mockup from voice, text and phone held forms", async () => {
    const view = await buildCredentialServesFromDeps({
      organization: true,
      textCandidates: () => [
        { form: "personal-account", via: "subscription", present: true, available: true, paid: false },
        { form: "personal-key", via: "speaker-key", present: true, available: true, paid: true },
      ],
      imageEntries: async () => ({
        keys: [{ source: "grok-account" }, { source: "org-key" }],
        heldForms: [],
      }),
      voiceEntries: async () => ({
        keys: [{ source: "grok-account", refused: "quota" }, { source: "org-account" }],
        heldForms: [],
      }),
      phoneEntries: async () => ({
        keys: [{ source: "grok-account" }],
        heldForms: heldFormsFromConfirm({ form: "personal-key", to: "personal-key" }),
      }),
      connectorCandidates: () => [
        { form: "personal-account", via: "subscription", present: true, available: true, paid: false },
      ],
    });

    expect(view.aspects.find((row) => row.aspect === "text")!.forms.map((f) => f.state)).toEqual([
      "active", "active", "absent", "absent",
    ]);
    expect(view.aspects.find((row) => row.aspect === "realtime")!.forms.map((f) => [f.form, f.state])).toEqual([
      ["personal-account", "out_of_credits"],
      ["personal-key", "absent"],
      ["org-account", "active"],
      ["org-key", "absent"],
    ]);
    expect(view.aspects.find((row) => row.aspect === "phone")!.forms.map((f) => [f.form, f.state])).toEqual([
      ["personal-account", "active"],
      ["personal-key", "held"],
      ["org-account", "absent"],
      ["org-key", "absent"],
    ]);
    expect(JSON.stringify(view)).not.toMatch(/sk-|xai-|grk-/);
  });

  it("hides organization forms when the server is solo", async () => {
    const view = await buildCredentialServesFromDeps({
      organization: false,
      textCandidates: () => [],
      imageEntries: async () => ({ keys: [], heldForms: [] }),
      voiceEntries: async () => ({ keys: [], heldForms: [] }),
      phoneEntries: async () => ({ keys: [], heldForms: [] }),
      connectorCandidates: () => [],
    });
    for (const aspect of view.aspects) {
      expect(aspect.forms.every((row) => row.form === "personal-account" || row.form === "personal-key")).toBe(true);
    }
  });
});
