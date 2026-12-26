// An engine runs a text's turn with its own tools only where each action it takes is asked about first (D-20261222-083).
import { describe, expect, it } from "vitest";

import { BOTMAIL_ENGINE_REFUSAL, UNPROVEN_ENGINE_REFUSAL } from "../mail/bot-inbound-mail.ts";
import { ENGINE_KINDS, engineOperationsShown } from "../runtime/capabilities.ts";
import { confinedEngineTurn, confinementInput, confineTurn } from "./unproven-turn.ts";

const engine = (driverKind: string, capabilities: { guestTurns?: string; withholdsHostTools?: boolean } = {}) => ({ driverKind, adapter: { capabilities } });

describe("how an engine runs a confined turn", () => {
  it("an email's is as it was: no shell, or refused", () => {
    expect(confinedEngineTurn(engine("claudeAgent", { guestTurns: "confined" }), true, false)).toBe("confined");
    expect(confinedEngineTurn(engine("grokAgent", { withholdsHostTools: true }), true, false)).toBe("refused");
    expect(confinedEngineTurn(engine("grokAgent"), false, false)).toBe("none");
  });

  it("a text's keeps its tools only on an engine that shows each action before it runs", () => {
    for (const kind of ENGINE_KINDS) {
      const asks = engineOperationsShown(kind) !== undefined || kind === "codex";
      expect(confinedEngineTurn(engine(kind, { withholdsHostTools: true }), true, true), kind).toBe(asks ? "asks" : "withheld");
    }
    expect(confinedEngineTurn(engine("cursorAgent"), true, true), "nothing would hold an action for her").toBe("refused");
    expect(confinedEngineTurn(engine("made-tomorrow"), true, true)).toBe("refused");
  });

  it("the driver is told to ask for everything, with no tool of its own where it cannot be trusted to", () => {
    expect(confinementInput("asks", () => "why")).toEqual({ callLine: true, asksEach: true });
    expect(confinementInput("withheld", () => "why")).toEqual({ callLine: true, asksEach: true, withholdHostTools: true });
    expect(confinementInput("confined", () => "why")).toEqual({ guestConfined: true, confinedWhy: "why" });
    expect(confinementInput("none", () => "why")).toEqual({});
  });

  it("a confined turn that no trigger's run opened asks on an engine whose only confined mode is Ask; a run's keeps its level", () => {
    expect(confinementInput("confined", () => "why", false)).toEqual({ guestConfined: true, confinedAsks: true, confinedWhy: "why" });
    expect(confinementInput("confined", () => "why", true)).toEqual({ guestConfined: true, confinedWhy: "why" });
    for (const confinement of ["asks", "withheld", "none"] as const) expect(confinementInput(confinement, () => "why", false), confinement).not.toHaveProperty("confinedAsks");
  });

  it("an engine that can do neither is refused in the words of what it is", () => {
    const refusal = (source: string | null) => {
      const botmailConfined = Object.assign(() => true, { unprovenBy: () => source, cards: () => source !== null });
      try {
        confineTurn({ cloudGuestDriven: () => false, cloudGuestDrivenHandoff: () => false, botmailConfined, guestEngineRefusal: () => "guest" }, { threadId: "t", opts: {}, text: "", instance: engine("cursorAgent") } as never);
      } catch (error) { return (error as Error).message; }
      return null;
    };
    expect(refusal("a-text")).toBe(UNPROVEN_ENGINE_REFUSAL);
    expect(refusal(null)).toBe(BOTMAIL_ENGINE_REFUSAL);
  });
});
