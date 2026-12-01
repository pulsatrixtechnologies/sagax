import { describe, expect, it } from "vitest";
import en from "../src/locales/en.json" with { type: "json" };
import fr from "../src/locales/fr.json" with { type: "json" };
import {
  EMERGENCY_ASK_DOWNGRADE_CAUSE,
  engineTokenCause,
  NO_REASON_CAUSE,
  NOTHING_ANSWERED_CAUSE,
  TURN_SAID_NOTHING_NOTE,
  TURN_STOPPED_ERROR,
  turnCauseIn,
  turnCauseSentenceKey,
  worksOnStoppedTurnCause,
  type WorksOnStoppedPlace,
} from "./turn-cause-words.ts";

const catalog = (pack: Record<string, string>) =>
  (key: string, vars?: Record<string, string>) => {
    const text = pack[key] ?? key;
    return vars ? text.replace(/\{(\w+)\}/g, (all, name: string) => (name in vars ? vars[name]! : all)) : text;
  };

describe("turn-cause English sources match the English catalog", () => {
  it("keeps each constant equal to its catalog line", () => {
    expect(en["chat.turnCause.emergencyAsk"]).toBe(EMERGENCY_ASK_DOWNGRADE_CAUSE);
    expect(en["chat.turnCause.nothingAnswered"]).toBe(NOTHING_ANSWERED_CAUSE);
    expect(en["chat.turnCause.noReason"]).toBe(NO_REASON_CAUSE);
    expect(en["chat.turnCause.stopped"]).toBe(TURN_STOPPED_ERROR);
    expect(en["chat.turnCause.saidNothing"]).toBe(TURN_SAID_NOTHING_NOTE);
    for (const place of ["off", "cloud", "vm", "local", "browser"] as WorksOnStoppedPlace[]) {
      expect(turnCauseIn(turnCauseSentenceKey(worksOnStoppedTurnCause(place))!, catalog(en)))
        .toBe(worksOnStoppedTurnCause(place));
    }
    expect(turnCauseIn(turnCauseSentenceKey(engineTokenCause("exit_code"))!, catalog(en)))
      .toBe(engineTokenCause("exit_code"));
  });
});

describe("turn-cause lines in French", () => {
  const sayFr = catalog(fr as Record<string, string>);

  it("says each cause in French with no dash", () => {
    const lines = [
      worksOnStoppedTurnCause("off"),
      worksOnStoppedTurnCause("cloud"),
      worksOnStoppedTurnCause("vm"),
      worksOnStoppedTurnCause("browser"),
      EMERGENCY_ASK_DOWNGRADE_CAUSE,
      NOTHING_ANSWERED_CAUSE,
      NO_REASON_CAUSE,
      engineTokenCause("exit_before_result"),
      TURN_STOPPED_ERROR,
      TURN_SAID_NOTHING_NOTE,
    ];
    for (const english of lines) {
      const known = turnCauseSentenceKey(english);
      expect(known, english).not.toBeNull();
      const said = turnCauseIn(known!, sayFr);
      expect(said).not.toBe(english);
      expect(said).not.toMatch(/[–—]/);
      expect(said.length).toBeGreaterThan(10);
    }
    expect(turnCauseIn(turnCauseSentenceKey(worksOnStoppedTurnCause("off"))!, sayFr)).toContain("Désactivé");
    expect(turnCauseIn(turnCauseSentenceKey(EMERGENCY_ASK_DOWNGRADE_CAUSE)!, sayFr)).toContain("Demander");
    expect(turnCauseIn(turnCauseSentenceKey(engineTokenCause("boom"))!, sayFr)).toContain("boom");
  });

  it("leaves unknown words alone", () => {
    expect(turnCauseSentenceKey("the bot's own words")).toBeNull();
  });
});
