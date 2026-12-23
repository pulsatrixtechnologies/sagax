import { afterEach, expect, it } from "vitest";
import { loadLocale, setLocale } from "@/lib/i18n";
import type { Bot, InstanceInfo } from "@/state/store";
import { foldedModelRowLabel } from "./ComposerControls";
import { delegateModelLabel } from "./DelegationList";
import { botModelEffortText } from "./settings/BotModelsSettings";

const instances = [{
  instanceId: "demo", displayName: "Demo",
  capabilities: { effortLevels: ["high", "persistent"] },
  models: { options: [
    { id: "one", label: "One", effortLevels: ["high"] },
    { id: "two", label: "Two", effortLevels: ["high", "persistent"] },
  ] },
}] as unknown as InstanceInfo[];
const bot = (model: string) => ({ modelSelection: { instanceId: "demo", model, effort: "persistent" } }) as Bot;

afterEach(() => { setLocale("en"); });

it.each([["en", "Persistent"], ["fr", "Persistant"]])("shows only offered Auto effort in %s", async (locale, label) => {
  await loadLocale(locale);
  const auto = (model: string) => foldedModelRowLabel(instances, { ...bot(model).modelSelection, auto: true });
  expect(auto("one")).toBe("Auto");
  expect(auto("two")).toBe(`Auto · ${label}`);
});

it.each([["en", "Persistent"], ["fr", "Persistant"]])("localizes only offered read-only effort in %s", async (locale, label) => {
  await loadLocale(locale);
  expect.soft(botModelEffortText(bot("one"), instances)).toBe("Demo · One");
  expect.soft(delegateModelLabel(bot("one"), instances)).toBe("One");
  expect(botModelEffortText(bot("two"), instances)).toBe(`Demo · Two · ${label}`);
  expect(delegateModelLabel(bot("two"), instances)).toBe(`Two ${label}`);
});
