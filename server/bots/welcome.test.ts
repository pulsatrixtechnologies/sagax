import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { introAdvance, introTaskCard } from "../intro-tour.ts";
import { newBotGreeting, seedGreetingPatches, welcomeMessages } from "./new-bot-greeting.ts";
import { loadWelcome } from "./welcome.ts";

it("reads the server welcome once and keeps the existing tour choices", ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), "welcome-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  expect(loadWelcome(dir)).toEqual({});
  writeFileSync(join(dir, "welcome.json"), JSON.stringify({ fr: { intro: [" Bonjour\n ici ", "Bienvenue!"], followup: "À toi." } }));
  const words = loadWelcome(dir);
  const [hello, task] = welcomeMessages("Juno", "fr", words);
  expect(hello.text).toBe("Bonjour ici\n\nBienvenue!");
  expect(task.card).toEqual({ ...introTaskCard("fr").card, subtitle: "À toi." });
  expect(introAdvance([hello, task], "Un projet")?.kind).toBe("card");
  expect(welcomeMessages("Juno", "en", words)[0].text).toBe(newBotGreeting("Juno", "en"));
  const messages = [{ ...hello, id: "1" }, { ...task, id: "2" }];
  expect(seedGreetingPatches(messages, "Juno", "en", words)?.greeting.text).toBe(newBotGreeting("Juno", "en"));
  expect(seedGreetingPatches(messages, "Juno", "fr", {})?.card.card).toEqual(introTaskCard("fr").card);
  expect(seedGreetingPatches([...messages, { id: "3", role: "user" }], "Juno", "fr", {})).toBeNull();
  expect(seedGreetingPatches([messages[0]!, { ...task, id: "2", card: { ...task.card, dismissed: true } }], "Juno", "fr", {})).toBeNull();
  const file = join(dir, "other.json");
  writeFileSync(file, '\uFEFF{"fr":{"intro":["Salut"]}}');
  expect(seedGreetingPatches(messages, "Juno", "fr", loadWelcome(dir, file))?.greeting.text).toBe("Salut");
});

it("rejects invalid files without logging their contents", ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), "welcome-"));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  onTestFinished(() => { warn.mockRestore(); rmSync(dir, { recursive: true, force: true }); });
  for (const raw of ["bad\ninput", ...[{ intro: [" "] }, { intro: ["a".repeat(601)] }, { intro: ["a","b","c","d"] }, { options: ["bad"] }].map(en => JSON.stringify({ en }))]) {
    writeFileSync(join(dir, "welcome.json"), raw);
    expect(loadWelcome(dir)).toEqual({});
  }
  expect(warn).toHaveBeenCalledTimes(5);
  expect(warn.mock.calls[1]?.[0]).toContain("en.intro.0");
  expect(warn.mock.calls[4]?.[0]).toContain("en.options");
  expect(warn.mock.calls.flat().join("")).not.toMatch(/bad|\n/);
});

it.each(["compose.yaml", "deploy/docker-compose.yml", "deploy/podman/compose.yaml"])("passes the welcome file through %s", path => {
  expect(readFileSync(path, "utf8")).toContain('SAGAX_WELCOME_FILE: ${SAGAX_WELCOME_FILE:-}');
});

it("passes the Helm welcome file value to the server", () => {
  const chart = "deploy/k8s/helm/server/";
  expect(readFileSync(chart + "values.yaml", "utf8")).toContain('welcomeFile: ""');
  expect(readFileSync(chart + "templates/deployment.yaml", "utf8")).toMatch(/name: SAGAX_WELCOME_FILE\s+value: .*Values\.welcomeFile/);
});
