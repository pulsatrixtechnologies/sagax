import { describe, expect, it } from "vitest";
import { grokQuietEnv } from "./grok-quiet-env.ts";

// Grok makes its own model calls beside the turn: a session title and an
// ultra-short dashboard line after each turn. On a computer's model each one
// re-reads the conversation for a title Sagax never shows, and the next
// message waits behind them. A local-model turn turns both off in its child;
// every other turn keeps Grok's defaults.
describe("grokQuietEnv", () => {
  it("switches the title and the dashboard-line calls off on a computer's model", () => {
    const quiet = { GROK_TITLE_REFRESH: "0", GROK_TURN_SUMMARY: "0" };
    expect(grokQuietEnv("omlx::demo-chat")).toEqual(quiet);
    expect(grokQuietEnv("deskabc123::demo-chat")).toEqual(quiet);
    expect(grokQuietEnv("ownabc123::demo-chat")).toEqual(quiet);
  });

  it("leaves a cloud model, an unknown host and no model alone", () => {
    expect(grokQuietEnv("grok-4.7")).toEqual({});
    expect(grokQuietEnv("notahost::demo-chat")).toEqual({});
    expect(grokQuietEnv(undefined)).toEqual({});
  });
});
