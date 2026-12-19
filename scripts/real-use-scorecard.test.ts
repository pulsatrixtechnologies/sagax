import { describe, expect, it } from "vitest";
import { renderScorecard, scoreCard, type Step } from "./real-use-scorecard.ts";

const step = (name: string, over: Partial<Step> = {}): Step => ({ name, ms: 100, consoleErrors: 0, pageErrors: 0, slow: false, ...over });

describe("real-use scorecard (#8599)", () => {
  it("a clean pass scores ten on all three angles", () => {
    const card = scoreCard([step("load"), step("open-routines")], true, 0);
    expect(card.pass).toBe(true);
    expect(card.scores).toEqual({ stability: 10, speed: 10, quality: 10 });
  });

  it("a failed step fails the pass and sinks stability and quality", () => {
    const card = scoreCard([step("load"), step("open-routines", { failed: "no target" })], true, 0);
    expect(card.pass).toBe(false);
    expect(card.scores.stability).toBeLessThan(10);
    expect(card.scores.quality).toBeLessThan(10);
  });

  it("a crash or a dead server sinks stability", () => {
    expect(scoreCard([step("load")], true, 1).scores.stability).toBeLessThan(10);
    expect(scoreCard([step("load")], false, 0).scores.stability).toBeLessThan(10);
  });

  it("slow steps cost speed", () => {
    const card = scoreCard([step("load"), step("open-routines", { slow: true, ms: 4_000 })], true, 0);
    expect(card.scores.speed).toBe(9);
  });

  it("the markdown names the three angles and the pass line", () => {
    const md = renderScorecard(scoreCard([step("load")], true, 0), "now");
    expect(md).toContain("| Stability | 10/10 |");
    expect(md).toContain("| Speed | 10/10 |");
    expect(md).toContain("| Quality | 10/10 |");
    expect(md).toContain("Pass: yes");
  });
});