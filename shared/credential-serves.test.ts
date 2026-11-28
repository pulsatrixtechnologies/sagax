// #5180: the Settings "what serves what" mapping. Pure; no secrets.
import { describe, expect, it } from "vitest";

import {
  buildCredentialServesView,
  CREDENTIAL_SERVE_ASPECTS,
  CREDENTIAL_TRY_ORDER,
  liveFormsFromCandidates,
  liveFormsFromVoiceKeys,
  serveStateFromCandidate,
  serveStateFromVoiceRefusal,
  voiceSourceToForm,
} from "./credential-serves.ts";

describe("credential-serves (#5180)", () => {
  it("maps voice sources and refusals onto the four forms", () => {
    expect(voiceSourceToForm("grok-account")).toBe("personal-account");
    expect(voiceSourceToForm("voice-key")).toBe("personal-key");
    expect(voiceSourceToForm("perspicax-key")).toBe("personal-key");
    expect(voiceSourceToForm("org-account")).toBe("org-account");
    expect(voiceSourceToForm("org-key")).toBe("org-key");
    expect(voiceSourceToForm("server")).toBeNull();
    expect(serveStateFromVoiceRefusal(undefined)).toBe("active");
    expect(serveStateFromVoiceRefusal("quota")).toBe("out_of_credits");
    expect(serveStateFromVoiceRefusal("key")).toBe("refused");
  });

  it("builds the mockup rows: text, realtime, phone held, org absents", () => {
    const view = buildCredentialServesView({
      organization: true,
      aspects: [
        {
          aspect: "text",
          forms: [
            { form: "personal-account", via: "subscription", state: "active" },
            { form: "personal-key", via: "speaker-key", state: "active" },
          ],
        },
        {
          aspect: "image",
          forms: [
            { form: "personal-account", via: "grok-account", state: "active" },
            { form: "org-key", via: "org-key", state: "active" },
          ],
        },
        {
          aspect: "realtime",
          forms: liveFormsFromVoiceKeys(
            [{ source: "grok-account", refused: "quota" }, { source: "org-account" }],
          ),
        },
        {
          aspect: "speech",
          forms: liveFormsFromVoiceKeys([{ source: "grok-account" }]),
        },
        {
          aspect: "phone",
          forms: liveFormsFromVoiceKeys(
            [{ source: "grok-account" }],
            ["personal-key"],
          ),
        },
        {
          aspect: "connector",
          forms: liveFormsFromCandidates([
            { form: "personal-account", via: "subscription", present: true, available: true, paid: false },
          ]),
        },
      ],
    });

    expect(view.organization).toBe(true);
    expect(view.aspects.map((row) => row.aspect)).toEqual([...CREDENTIAL_SERVE_ASPECTS]);

    const text = view.aspects.find((row) => row.aspect === "text")!;
    expect(text.forms.map((row) => [row.rank, row.form, row.state])).toEqual([
      [1, "personal-account", "active"],
      [2, "personal-key", "active"],
      [3, "org-account", "absent"],
      [4, "org-key", "absent"],
    ]);

    const realtime = view.aspects.find((row) => row.aspect === "realtime")!;
    expect(realtime.forms.map((row) => [row.form, row.state])).toEqual([
      ["personal-account", "out_of_credits"],
      ["personal-key", "absent"],
      ["org-account", "active"],
      ["org-key", "absent"],
    ]);

    const phone = view.aspects.find((row) => row.aspect === "phone")!;
    expect(phone.forms.map((row) => [row.form, row.state])).toEqual([
      ["personal-account", "active"],
      ["personal-key", "held"],
      ["org-account", "absent"],
      ["org-key", "absent"],
    ]);

    expect(JSON.stringify(view)).not.toMatch(/sk-|xai-|grk-/);
  });

  it("skips organization forms on a solo server", () => {
    const view = buildCredentialServesView({
      organization: false,
      aspects: [{
        aspect: "text",
        forms: [{ form: "personal-account", via: "subscription", state: "active" }],
      }],
    });
    const text = view.aspects.find((row) => row.aspect === "text")!;
    expect(text.forms.map((row) => row.form)).toEqual(["personal-account", "personal-key"]);
    expect(CREDENTIAL_TRY_ORDER).toEqual(["personal-account", "personal-key", "org-account", "org-key"]);
  });

  it("reads a candidate's present/available/state", () => {
    expect(serveStateFromCandidate({ present: false, available: false })).toBe("absent");
    expect(serveStateFromCandidate({ present: true, available: true })).toBe("active");
    expect(serveStateFromCandidate({ present: true, available: false, state: "out_of_credits" })).toBe("out_of_credits");
    expect(serveStateFromCandidate({ present: true, available: false, state: "expired" })).toBe("refused");
  });
});
