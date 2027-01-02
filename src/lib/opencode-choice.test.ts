import { afterEach, expect, it } from "vitest";
import { localeChoices } from "@/locales";
import { loadLocale, setLocale } from "./i18n";
import { localizedEngineCause } from "./engine-error-text";
import { activityPreview } from "./failed-turn";
import { routineRunSummary } from "./routine-display";
import { localizedServerLine } from "./step-label";
import { failedTurnTool } from "../../shared/failed-turn";

const cause = "OpenCode no longer offers this free model. Choose a model for this bot.";
afterEach(() => setLocale("en"));

it.each(localeChoices)("shows the model choice in chat, rooms, routines and handoffs in $code", async ({ code }) => {
  await loadLocale(code);
  const line = localizedEngineCause(cause);
  expect(line).toBeTruthy();
  if (code === "en") expect(line).toBe(cause);
  else expect(line).not.toBe(cause);
  expect(activityPreview(failedTurnTool(cause), undefined)).toBe(line);
  expect(routineRunSummary({ status: "failed", error: cause })).toEqual({ text: line });
  const detail = cause + " No tool calls were seen before it stopped.";
  expect(localizedServerLine(detail)).toBe(line);
  expect(localizedServerLine("Send failed - Delegated turn did not finish \u2014 " + detail)).toContain(line);
});
