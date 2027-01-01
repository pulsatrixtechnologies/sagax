import { afterEach, describe, expect, it } from "vitest";
import { en } from "@/locales";
import { setLocale } from "@/lib/i18n";
import {
  ENGINE_REMOVED_MESSAGE,
  ENGINE_REMOVED_PERSON,
  NO_ENGINE_MESSAGE,
  NO_ENGINE_PERSON,
} from "../../shared/bot-engine-error";
import { ENGINE_SIGN_IN_NOTES } from "../../shared/engine-sign-in-words";
import { MODEL_ACCESS_DISABLED_MESSAGE } from "../../shared/model-access-disabled";
import { CUT_TWICE, PARALLEL_NOT_STARTED, TURN_CUT_BY_RESTART, TURN_RESUME_FAILED_PREFIX, outwardSentence, outwardUnknownSentence } from "../../shared/restart-words";
import {
  EMERGENCY_ASK_DOWNGRADE_CAUSE,
  NOTHING_ANSWERED_CAUSE,
  NO_REASON_CAUSE,
  TURN_STOPPED_ERROR,
  worksOnStoppedTurnCause,
} from "../../shared/turn-cause-words";
import { LOCAL_MODEL_FAILURE_EN, localModelFailureWords } from "../../shared/local-model-failure-words";
import { engineErrorMessage, localizedEngineCause, restartSentence } from "./engine-error-text";

afterEach(() => setLocale("en"));

it.each(Object.values(ENGINE_SIGN_IN_NOTES))("localizes a stored engine sign-in error: %s", (note) => {
  setLocale("en");
  expect(localizedEngineCause(note)).toBe(note);
  setLocale("fr");
  expect(localizedEngineCause(note)).toContain("n’est pas connecté.");
  expect(localizedEngineCause(note)).not.toContain("is not signed in");
});

describe("a missing engine, in the app's language", () => {
  it("keeps the English catalog equal to the sentence the server sends", () => {
    expect(en["composer.error.noEngine"]).toBe(NO_ENGINE_PERSON);
    expect(en["composer.error.engineRemoved"]).toBe(ENGINE_REMOVED_PERSON);
  });

  it("translates the code, and the French sentence older chats stored", () => {
    setLocale("en");
    expect(engineErrorMessage({ error: NO_ENGINE_MESSAGE, code: "no_engine" })).toBe(NO_ENGINE_PERSON);
    expect(localizedEngineCause(NO_ENGINE_MESSAGE)).toBe(NO_ENGINE_PERSON);
    expect(localizedEngineCause(ENGINE_REMOVED_MESSAGE)).toBe(ENGINE_REMOVED_PERSON);
    setLocale("fr");
    expect(engineErrorMessage({ code: "no_engine", error: NO_ENGINE_PERSON })).toBe(
      "Ce bot n'a pas de moteur : choisis-en un dans Modifier le bot > Modèle",
    );
    expect(localizedEngineCause(NO_ENGINE_MESSAGE)).toBe(
      "Ce bot n'a pas de moteur : choisis-en un dans Modifier le bot > Modèle",
    );
    expect(localizedEngineCause(ENGINE_REMOVED_MESSAGE)).toBe(
      "Le moteur de ce bot n'est plus disponible : choisis-en un autre dans Modifier le bot > Modèle",
    );
  });

  it("leaves every other refusal alone", () => {
    expect(engineErrorMessage({ error: "The port is taken" })).toBeNull();
    expect(engineErrorMessage(null)).toBeNull();
    expect(localizedEngineCause("rate limited")).toBeNull();
  });
});

describe("#1450 a model turned off on the paying account, in the app's language", () => {
  it("says what to do instead of the vendor's raw words", () => {
    setLocale("en");
    expect(localizedEngineCause(MODEL_ACCESS_DISABLED_MESSAGE)).toContain("Pick another model in Edit bot > Model");
    setLocale("fr");
    expect(localizedEngineCause(MODEL_ACCESS_DISABLED_MESSAGE)).toContain("Choisis un autre modèle");
    expect(localizedEngineCause("Internal error: Upstream request failed: Model access is disabled")).toBeNull();
  });
});

describe("the lines a restart leaves, in the app's language", () => {
  it("says them in French", () => {
    setLocale("fr");
    expect(localizedEngineCause(TURN_CUT_BY_RESTART)).toBe("Tour interrompu : Sagax a redémarré");
    expect(localizedEngineCause(`${TURN_RESUME_FAILED_PREFIX}boom`)).toContain("boom");
    expect(localizedEngineCause(PARALLEL_NOT_STARTED)).not.toBe(PARALLEL_NOT_STARTED);
  });
  it("keeps the English words equal to the server's", () => {
    setLocale("en");
    expect(localizedEngineCause(TURN_CUT_BY_RESTART)).toBe(en["chat.restart.cut"]);
  });
});

describe("M-20261129-059: turn stop and silent causes in the app's language", () => {
  it("keeps the English catalog equal to the server's lines", () => {
    setLocale("en");
    expect(localizedEngineCause(worksOnStoppedTurnCause("off"))).toBe(worksOnStoppedTurnCause("off"));
    expect(localizedEngineCause(EMERGENCY_ASK_DOWNGRADE_CAUSE)).toBe(EMERGENCY_ASK_DOWNGRADE_CAUSE);
    expect(localizedEngineCause(NOTHING_ANSWERED_CAUSE)).toBe(NOTHING_ANSWERED_CAUSE);
    expect(localizedEngineCause(NO_REASON_CAUSE)).toBe(NO_REASON_CAUSE);
    expect(localizedEngineCause(TURN_STOPPED_ERROR)).toBe(TURN_STOPPED_ERROR);
  });

  it("says them in French with no dash", () => {
    setLocale("fr");
    for (const cause of [worksOnStoppedTurnCause("cloud"), EMERGENCY_ASK_DOWNGRADE_CAUSE, NOTHING_ANSWERED_CAUSE, NO_REASON_CAUSE, TURN_STOPPED_ERROR]) {
      const said = localizedEngineCause(cause);
      expect(said, cause).not.toBeNull();
      expect(said).not.toBe(cause);
      expect(said).not.toMatch(/[–—]/);
    }
    expect(localizedEngineCause(worksOnStoppedTurnCause("off"))).toContain("Désactivé");
    expect(localizedEngineCause(EMERGENCY_ASK_DOWNGRADE_CAUSE)).toContain("Demander");
  });
});

describe("a turn that failed on a model server on the person's own network", () => {
  it("keeps the English card on the words the server wrote", () => {
    setLocale("en");
    expect(localizedEngineCause(LOCAL_MODEL_FAILURE_EN.down)).toBe(LOCAL_MODEL_FAILURE_EN.down);
    const withReason = localModelFailureWords("key", "invalid api key");
    expect(localizedEngineCause(withReason)).toBe(withReason);
  });

  it("says the same failure in French, and keeps the server's own reason", () => {
    setLocale("fr");
    const said = localizedEngineCause(LOCAL_MODEL_FAILURE_EN.down)!;
    expect(said).not.toBe(LOCAL_MODEL_FAILURE_EN.down);
    expect(said).not.toMatch(/[–—]/);
    expect(said).toContain("Le modèle local ne répond pas");
    expect(said).toContain("le serveur de modèles");
    const withReason = localizedEngineCause(localModelFailureWords("key", "invalid api key"))!;
    expect(withReason).toContain("clé d'API");
    expect(withReason).toContain("invalid api key");
  });

  it("leaves the transport words to plain-error, which never invents a local server", () => {
    setLocale("fr");
    expect(localizedEngineCause("upstream HTTP 502: upstream unreachable")).toBeNull();
    expect(localizedEngineCause("fetch failed")).toBeNull();
  });
});

describe("#3217 a cut turn that already acted outward, in the app's language", () => {
  const line = outwardSentence([{ kind: "email", label: "GMAIL_SEND_EMAIL" }, { kind: "payment", label: "STRIPE_CREATE_REFUND" }], 1);

  it("keeps the English catalog equal to the line the server stores", () => {
    setLocale("en");
    expect(restartSentence(line)).toBe(line);
    expect(restartSentence(CUT_TWICE)).toBe(CUT_TWICE);
    expect(restartSentence(outwardUnknownSentence(["GMAIL_SEND_EMAIL"]))).toBe(outwardUnknownSentence(["GMAIL_SEND_EMAIL"]));
  });

  it("says the line and what it did in French", () => {
    setLocale("fr");
    expect(restartSentence(line)).toBe(
      "Interrompu par un redémarrage de Sagax après avoir déjà envoyé un courriel (GMAIL_SEND_EMAIL), fait un paiement (STRIPE_CREATE_REFUND) et 1 de plus ; pas repris, pour que rien ne soit fait deux fois.");
    expect(restartSentence(CUT_TWICE)).toContain("Interrompu par un autre redémarrage de Sagax");
    expect(restartSentence(outwardUnknownSentence(["GMAIL_SEND_EMAIL"]))).toBe(
      "Impossible de confirmer cette étape après le redémarrage, alors elle n'a pas été refaite : GMAIL_SEND_EMAIL");
  });
});

it("points a signed-out MiniMax account to Settings in either language", () => {
  setLocale("en");
  expect(localizedEngineCause(ENGINE_SIGN_IN_NOTES.minimaxCode)).toContain("Settings");
  setLocale("fr");
  expect(localizedEngineCause(ENGINE_SIGN_IN_NOTES.minimaxCode)).toContain("Réglages");
});
