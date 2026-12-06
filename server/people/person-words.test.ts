import { describe, expect, it } from "vitest";
import en from "../../src/locales/en.json" with { type: "json" };
import fr from "../../src/locales/fr.json" with { type: "json" };
import { ENGINE_SIGN_IN_NOTES } from "../../shared/engine-sign-in-words.ts";
import { botTextIn, personLanguageCode, personWord, serverLineIn } from "./person-words.ts";
import { MCP_CREDENTIALS_REFUSED } from "../../shared/connector-refusal.ts";
import { LOCAL_MODEL_FAILURE_EN, localModelFailureWords } from "../../shared/local-model-failure-words.ts";
import {
  EMERGENCY_ASK_DOWNGRADE_CAUSE,
  engineTokenCause,
  NO_REASON_CAUSE,
  NOTHING_ANSWERED_CAUSE,
  TURN_SAID_NOTHING_NOTE,
  TURN_STOPPED_ERROR,
  worksOnStoppedTurnCause,
} from "../../shared/turn-cause-words.ts";

describe("#3512: the words of a server-posted card come from the locale catalogs", () => {
  it("reads the person's language, French unless it names English", () => {
    expect(personLanguageCode("fr-CA")).toBe("fr");
    expect(personLanguageCode("en-US")).toBe("en");
    expect(personLanguageCode("")).toBe("fr");
    expect(personLanguageCode(undefined)).toBe("fr");
  });

  it("fills placeholders and falls back to English, then to the key", () => {
    expect(personWord("fr", "proactive.briefOffer.body", { time: "8 h 00" })).toBe((fr as Record<string, string>)["proactive.briefOffer.body"]!.replace("{time}", "8 h 00"));
    expect(personWord("en", "proactive.briefOffer.title")).toBe((en as Record<string, string>)["proactive.briefOffer.title"]);
    expect(personWord("fr", "no.such.key")).toBe("no.such.key");
  });

  it("the brief offer's words are in both catalogs, with no dash", () => {
    for (const key of ["proactive.briefOffer.title", "proactive.briefOffer.body", "proactive.briefOffer.yes", "proactive.briefOffer.notNow"]) {
      for (const catalog of [en, fr] as Array<Record<string, string>>) {
        expect(catalog[key], key).toBeTruthy();
        expect(catalog[key]).not.toMatch(/[–—]/);
      }
    }
  });
});

describe("#3515: a line the server stored, in the reader's language", () => {
  it("recognises each stored line back into its key", () => {
    expect(serverLineIn("fr-CA", "notice: Workspace: In the cloud")).toBe("Dans l'infonuagique");
    expect(serverLineIn("fr", "Asked by Beta")).toBe("Beta a demandé");
    expect(serverLineIn("fr", "Resuming after a restart")).toBe((fr as Record<string, string>)["step.resuming"]);
    expect(serverLineIn("fr", "Could not confirm this step after the restart, so it was not run again: GMAIL_SEND_EMAIL"))
      .toBe("Impossible de confirmer cette étape après le redémarrage, alors elle n'a pas été refaite : GMAIL_SEND_EMAIL");
    expect(serverLineIn("fr", "the bot's own words")).toBe("the bot's own words");
  });

  it("an English reader reads English, the connector's refusal shortened with its step", () => {
    expect(serverLineIn("en", "notice: Workspace: In the cloud")).toBe("notice: Workspace: In the cloud");
    const refusal = serverLineIn("en", `MCP error -32603: ${MCP_CREDENTIALS_REFUSED}`);
    expect(refusal).toBe(`MCP error -32603: ${(en as Record<string, string>)["chat.connectorCredentialsRefused"]}`);
    expect(refusal.length).toBeLessThan(MCP_CREDENTIALS_REFUSED.length);
  });

  it("the new lines are in both catalogs, with no dash", () => {
    const keys = Object.keys(en).filter((key) => key.startsWith("routineRun.text.") || key.startsWith("proactive.nothingYet.") || key === "chat.connectorCredentialsRefused");
    expect(keys.length).toBe(25);
    for (const key of keys) {
      for (const catalog of [en, fr] as Array<Record<string, string>>) {
        expect(catalog[key], key).toBeTruthy();
        expect(catalog[key]).not.toMatch(/[–—]/);
      }
    }
  });
});

describe("#3515: a failed or partial run, said for a text-only reader", () => {
  it("says the state and the bot's reason in the reader's language", () => {
    expect(botTextIn("fr-CA", "Je n'ai pas pu entrer.", { state: "failed", reason: "the login was refused" }))
      .toBe("Je n'ai pas pu entrer.\n\nNon terminée : the login was refused");
    expect(botTextIn("en", "", { state: "partial" })).toBe("Partly done: The bot reported that only part of the work was done.");
    expect(botTextIn("fr", "Rien de spécial.", undefined)).toBe("Rien de spécial.");
  });
});

describe("M-20261129-059: turn stop and silent causes in the reader's language", () => {
  const causes = [
    worksOnStoppedTurnCause("off"),
    worksOnStoppedTurnCause("cloud"),
    worksOnStoppedTurnCause("vm"),
    worksOnStoppedTurnCause("browser"),
    EMERGENCY_ASK_DOWNGRADE_CAUSE,
    NOTHING_ANSWERED_CAUSE,
    NO_REASON_CAUSE,
    engineTokenCause("exit_code"),
    TURN_STOPPED_ERROR,
    TURN_SAID_NOTHING_NOTE,
  ];

  it("keeps English unchanged for an English reader", () => {
    for (const cause of causes) {
      expect(serverLineIn("en", cause)).toBe(cause);
      expect(serverLineIn(undefined, cause)).toBe(cause);
    }
  });

  it("says each cause in French for a French reader, with no dash", () => {
    for (const cause of causes) {
      const said = serverLineIn("fr-CA", cause);
      expect(said, cause).not.toBe(cause);
      expect(said).not.toMatch(/[–—]/);
    }
    expect(serverLineIn("fr", worksOnStoppedTurnCause("off"))).toBe((fr as Record<string, string>)["chat.turnCause.worksOnStopped"]!.replace("{place}", (fr as Record<string, string>)["chat.turnCause.place.off"]!));
    expect(serverLineIn("fr", EMERGENCY_ASK_DOWNGRADE_CAUSE)).toBe((fr as Record<string, string>)["chat.turnCause.emergencyAsk"]);
    expect(serverLineIn("fr", NOTHING_ANSWERED_CAUSE)).toBe((fr as Record<string, string>)["chat.turnCause.nothingAnswered"]);
    expect(serverLineIn("fr", NO_REASON_CAUSE)).toBe((fr as Record<string, string>)["chat.turnCause.noReason"]);
    expect(serverLineIn("fr", TURN_STOPPED_ERROR)).toBe((fr as Record<string, string>)["chat.turnCause.stopped"]);
    expect(serverLineIn("fr", TURN_SAID_NOTHING_NOTE)).toBe((fr as Record<string, string>)["chat.turnCause.saidNothing"]);
  });
});

describe("a turn that failed on the person's own model server, in the reader's language", () => {
  const stored = localModelFailureWords("down", "upstream unreachable");

  it("keeps the stored English for an English reader, and says it in French for a French one", () => {
    expect(serverLineIn("en", stored)).toBe(stored);
    const said = serverLineIn("fr-CA", stored);
    expect(said).not.toBe(stored);
    expect(said).not.toMatch(/[–—]/);
    expect(said).toContain("Le modèle local ne répond pas");
    // The server's own reason is nobody's to translate: it stays where it was said.
    expect(said).toContain("upstream unreachable");
    expect(serverLineIn("fr", LOCAL_MODEL_FAILURE_EN.key)).toBe((fr as Record<string, string>)["chat.error.localModelKey"]);
  });

  it("leaves words that name no local server exactly as they are", () => {
    expect(serverLineIn("fr-CA", "xAI HTTP 502: upstream unreachable")).toBe("xAI HTTP 502: upstream unreachable");
  });
});

it.each(Object.values(ENGINE_SIGN_IN_NOTES))("says the engine sign-in note in the reader's language: %s", (note) => {
  expect(serverLineIn("en", note)).toBe(note);
  expect(serverLineIn("fr-CA", note)).toContain("n’est pas connecté.");
  expect(serverLineIn("fr-CA", note)).not.toContain("is not signed in");
});

it("says the exhausted reconnect line in the reader's language (#6089)", () => {
  const stored = en["limitFailover.reconnect"];
  expect(serverLineIn("en", stored)).toBe(stored);
  expect(serverLineIn(undefined, stored)).toBe(stored);
  expect(serverLineIn("fr-CA", stored)).toBe(fr["limitFailover.reconnect"]);
});
