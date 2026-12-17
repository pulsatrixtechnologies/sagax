import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  CLASS_TIER,
  DECISION_MODEL_NOTE,
  DECISION_MODEL_SIGNAL,
  TIER_TABLE,
  attachmentsInText,
  autoModelRecord,
  bareModelId,
  classifyTask,
  concrete,
  explainPick,
  familyOfModel,
  isModelRefusal,
  modelForTier,
  nextInChain,
  orderEngines,
  pickEquivalentModel,
  pickOrchestrationModel,
  pickVoiceModel,
  pickWorkerModel,
  tierOfModel,
  wordsToClassify,
  type AutoEngine,
  type CatalogFacts,
  type CatalogLookup,
} from "./model-auto.ts";
import { unpackCatalog } from "../model-catalog/trim.ts";
import { STATIC_CODEX_MODELS } from "../drivers/codex-catalog.ts";
import { STATIC_CLAUDE_MODELS } from "../drivers/claude/config.ts";

// A small fixture catalogue: what models.dev says, by bare id.
const FACTS: Record<string, CatalogFacts> = {
  "claude-opus-5-5": { name: "Claude Opus 5.5", reasoning: true, vision: true, context: 1_000_000, costInput: 4, costOutput: 20, releaseDate: "2026-09-22" },
  "claude-opus-5": { name: "Claude Opus 5", reasoning: true, vision: true, context: 1_000_000, costInput: 5, costOutput: 25, releaseDate: "2026-07-24" },
  "claude-fable-5-1": { name: "Claude Fable 5.1", reasoning: true, vision: true, context: 1_000_000, costInput: 10, costOutput: 50, releaseDate: "2026-09-01" },
  "claude-sonnet-5-5": { name: "Claude Sonnet 5.5", reasoning: true, vision: true, context: 1_000_000, costInput: 2, costOutput: 10, releaseDate: "2026-09-28" },
  "claude-sonnet-5": { name: "Claude Sonnet 5", reasoning: true, vision: true, context: 1_000_000, costInput: 2, costOutput: 10, releaseDate: "2026-06-30" },
  "claude-haiku-4-5": { name: "Claude Haiku 4.5", reasoning: true, vision: true, context: 200_000, costInput: 1, costOutput: 5, releaseDate: "2025-10-16" },
  "gpt-6-astra": { name: "GPT-6 Astra", reasoning: true, vision: true, context: 1_050_000, costInput: 10, costOutput: 50, releaseDate: "2026-09-04" },
  "gpt-6-sol": { name: "GPT-6 Sol", reasoning: true, vision: true, context: 1_050_000, costInput: 2, costOutput: 10, releaseDate: "2026-09-22" },
  "gpt-5.6-sol": { name: "GPT-5.6 Sol", reasoning: true, vision: true, context: 1_050_000, costInput: 5, costOutput: 30, releaseDate: "2026-07-09" },
  "gpt-5.6-luna": { name: "GPT-5.6 Luna", reasoning: true, vision: true, context: 1_050_000, costInput: 0.2, costOutput: 1.2, releaseDate: "2026-07-09" },
  "gpt-5.5-codex": { name: "GPT-5.5 Codex", reasoning: true, vision: false, context: 400_000, costInput: 1.25, costOutput: 10, releaseDate: "2026-05-01" },
  "grok-4.7": { name: "Grok 4.7", reasoning: true, vision: true, context: 500_000, costInput: 2, costOutput: 6, releaseDate: "2026-09-21" },
  "grok-4-fast": { name: "Grok 4 Fast", reasoning: true, vision: true, context: 2_000_000, costInput: 0.2, costOutput: 0.5, releaseDate: "2025-09-23" },
  "local-big": { name: "Local Big", reasoning: true, vision: false, context: 128_000, costInput: 0, costOutput: 0 },
  "local-small": { name: "Local Small", reasoning: false, vision: false, context: 32_000 },
};
const catalog: CatalogLookup = (_driver, id) => FACTS[bareModelId(id)];

// These three engines take pictures in a message, as their adapters say
// (AutoEngine.images, copied by autoEnginesFor). A message that carries
// pictures now asks the engine too, not the row alone, so the fixtures state
// it. The local engine below states none: it takes no pictures.
const claude: AutoEngine = {
  instanceId: "claude",
  driverKind: "claudeAgent",
  displayName: "Claude Code",
  images: true,
  via: "subscription",
  effortLevels: ["low", "medium", "high"],
  models: {
    default: "claude-sonnet-5",
    options: [
      { id: "claude-fable-5-1", label: "Claude Fable 5.1" },
      { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
      { id: "claude-opus-5", label: "Claude Opus 5" },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
      { id: "claude-sonnet-5", label: "Claude Sonnet 5" },
      { id: "claude-haiku-4-5", label: "Claude Haiku 4.5" },
      { id: "claude-unlisted-9", label: "Not in the catalogue" },
    ],
  },
};
const codex: AutoEngine = {
  instanceId: "codex",
  driverKind: "codex",
  displayName: "Codex",
  images: true,
  via: "speaker-key",
  models: {
    default: "gpt-5.6-sol",
    options: [
      { id: "gpt-6-astra", label: "GPT-6 Astra" },
      { id: "gpt-6-sol", label: "GPT-6 Sol" },
      { id: "gpt-5.6-sol", label: "GPT-5.6 Sol" },
      { id: "gpt-5.6-luna", label: "GPT-5.6 Luna" },
      { id: "gpt-5.5-codex", label: "GPT-5.5 Codex" },
    ],
  },
};
const grok: AutoEngine = {
  instanceId: "grok-build",
  driverKind: "grokAgent",
  displayName: "Grok Build",
  images: true,
  via: "org-key",
  models: { default: "grok-4.7", options: [{ id: "grok-4.7", label: "Grok 4.7" }, { id: "grok-4-fast", label: "Grok 4 Fast" }] },
};
const local: AutoEngine = {
  instanceId: "ollama",
  driverKind: "openai-compat",
  displayName: "Ollama",
  models: { default: "local-small", options: [{ id: "local-big", label: "Local Big" }, { id: "local-small", label: "Local Small" }] },
};

const claudeBase = { instanceId: "claude", model: "claude-sonnet-5", effort: "high" as const, auto: true as const };
const codexBase = { instanceId: "codex", model: "gpt-5.6-sol", auto: true as const };

describe("classifyTask", () => {
  const cases: Array<[string, Parameters<typeof classifyTask>[0], string]> = [
    ["an attached image", { text: 'What is wrong here? <attached-image path="/a/shot.png" name="shot.png" />' }, "vision"],
    ["an image by file name", { text: "check this", attachments: [{ kind: "file", name: "mockup.PNG" }] }, "vision"],
    ["a huge paste", { text: "x ".repeat(40_000) }, "large-context"],
    ["big attachments", { text: "go through these", attachments: [{ kind: "file", name: "a.pdf", bytes: 900_000 }] }, "large-context"],
    ["many files", { text: "compare", attachments: Array.from({ length: 5 }, (_, i) => ({ kind: "file" as const, name: `f${i}.txt` })) }, "large-context"],
    ["a summary", { text: "Summarize the quarterly report and list the three risks it names for the board." }, "long-reading"],
    ["a summary in French", { text: "Résume ce rapport en cinq points pour la direction, s'il te plaît." }, "long-reading"],
    ["a document attachment", { text: "what does it say?", attachments: [{ kind: "file", name: "contract.pdf" }] }, "long-reading"],
    ["a refactor", { text: "Refactor the session store so the tests stop flaking, then fix the bug in server/store.ts." }, "coding"],
    ["a code fence", { text: "Why does this fail?\n```ts\nconst a: number = 'x';\n```" }, "coding"],
    ["a bug in French", { text: "Corrige le bogue dans la fonction de facturation et ajoute des tests unitaires." }, "coding"],
    ["a plan", { text: "Design the architecture for the new billing flow and weigh the trade-offs of each option before we decide." }, "reasoning"],
    ["a plan in French", { text: "Planifie la feuille de route du trimestre et évalue les compromis." }, "reasoning"],
    ["tool-heavy work", { text: "Sync the tickets from the service desk, export them, then upload the backup to the shared drive." }, "automation"],
    ["a lookup", { text: "Translate this line to Spanish." }, "quick"],
    ["a short message with no signal", { text: "hello there" }, "quick"],
    ["a long message with no signal", { text: "We talked about many things yesterday at the meeting and ".repeat(8) }, "general"],
  ];
  it.each(cases)("%s", (_name, input, expected) => {
    expect(classifyTask(input).taskClass).toBe(expected);
  });

  it.each([
    ["évaluer in French", "Peux-tu évaluer les deux fournisseurs et nous dire lequel garder?", "reasoning"],
    ["a summary asked in French", "Fais un résumé de la réunion d'hier pour l'équipe.", "long-reading"],
    ["par rapport à", "Est-ce que le prix a monté par rapport à l'an passé chez ce client? Dis-moi juste oui ou non.", "quick"],
    ["5 minutes", "Remind me in 5 minutes to call the supplier back.", "quick"],
    ["en fonction de", "Choisis la date en fonction de la disponibilité de Marie.", "quick"],
    ["code postal", "Quel est le code postal de Victoriaville?", "quick"],
    ["image de marque", "Notre image de marque doit rester sobre, note-le.", "quick"],
    ["options for lunch", "What options do we have for lunch?", "quick"],
    ["a letter", "Write a letter to the landlord about the broken heater.", "general"],
    ["a short email", "Draft a short email thanking Paul for his help.", "general"],
    ["un courriel", "Rédige un courriel à Julie pour confirmer la rencontre.", "general"],
  ] as const)("reads everyday words as everyday words: %s", (_name, text, expected) => {
    expect(classifyTask({ text }).taskClass).toBe(expected);
  });

  it.each([
    ["a script in French", "écris-moi un script"],
    ["a bash script beside documents", "écris-moi un script bash qui sauvegarde mes documents"],
    ["a script beside documents", "écris-moi un script qui sauvegarde mes documents"],
    ["a script beside photos", "write me a python script that renames my photos by date"],
    ["a small script beside photos", "peux-tu me faire un petit script pour renommer mes photos"],
    ["a PowerShell script", "fais-moi un script powershell pour vider la corbeille"],
  ] as const)("reads a script asked for as code (D-20261207-037): %s", (_name, text) => {
    expect(classifyTask({ text }).taskClass).toBe("coding");
  });

  it.each([
    ["a transcript", "Send me the transcript of the meeting."],
    ["a manuscript", "a manuscript"],
    ["scripture", "a passage of scripture"],
  ] as const)("never reads script inside another word: %s", (_name, text) => {
    expect(classifyTask({ text }).taskClass).not.toBe("coding");
  });

  // #6679: the script words also sent everyday sentences to code
  it.each([
    ["the script of a meeting", "Can you send me the script of the meeting?"],
    ["a script for a talk", "I need the script for my talk tomorrow."],
    ["le script d'une réunion", "Envoie-moi le script de la réunion de ce matin."],
    ["a person named like a shell", "Tell Bash I'll be late for lunch."],
    ["a person named like a shell, in French", "Dis à Bash que je serai en retard."],
    ["the script of a speech", "Can you read the script of my speech before tonight?"],
    ["le script d'une vidéo", "Relis le script d'une vidéo que je tourne demain."],
    ["le script d'une présentation", "Envoie-moi le script pour ma présentation de lundi."],
    ["no script asked, for + a thing", "Can you book a slot for the meeting room"],
    ["no script asked, for + files", "Send me the link for the video files"],
    ["no script asked, agenda for tasks", "the agenda for the meeting tasks"],
    ["no script asked, in French, pour + a thing", "réserve la salle pour la réunion de demain"],
  ] as const)("reads the script words in their everyday sense as everyday words: %s", (_name, text) => {
    expect(classifyTask({ text }).taskClass).not.toBe("coding");
  });

  // #6679: only the text of a meeting, a talk or a video is not code; a
  // script for anything else (a server, a migration, a backup) still is (D-20261207-037)
  it.each([
    ["a script for a server, in French", "Écris-moi un script pour mon serveur"],
    ["a script for a migration, in French", "Fais un script pour la migration"],
    ["a script for a migration", "I need a script for the migration of the database"],
    ["a script for a backup", "Write a script for the backup of my server"],
    ["a script of the deploy", "Write the script of the deploy for staging"],
    ["un script de la sauvegarde", "Écris le script de la sauvegarde de mes fichiers"],
    // a text noun used as a modifier before another noun is code, and only
    // when the word script comes right before of/for/de/pour (#6679)
    ["a script for the presentation layer", "Write a script for the presentation layer"],
    ["a script for the video encoding pipeline", "a script for the video encoding pipeline"],
    ["a script for the meeting room booking API", "a script for the meeting room booking API"],
    ["a script de la file d'attente", "Écris un script de la file d'attente des courriels"],
    ["un script pour les fichiers vidéo", "Envoie-moi un script pour les fichiers vidéo du dossier partagé"],
  ] as const)("reads a script for anything but a text as code: %s", (_name, text) => {
    expect(classifyTask({ text }).taskClass).toBe("coding");
  });

  it("lets the bot's role break a tie", () => {
    expect(classifyTask({ text: "Take care of the thing we discussed this morning with the whole team, carefully and completely, please. ".repeat(3), role: "Senior software engineer" }).taskClass).toBe("coding");
    expect(classifyTask({ text: "Take care of the thing we discussed this morning with the whole team, carefully and completely, please. ".repeat(3), role: "Research analyst" }).taskClass).toBe("long-reading");
  });

  it("is deterministic and names its signals", () => {
    const input = { text: "Refactor the parser and fix the failing test" };
    expect(classifyTask(input)).toEqual(classifyTask(input));
    expect(classifyTask(input).signals).toContain("coding words");
  });

  it("does not count a word inside another word", () => {
    expect(classifyTask({ text: "Give me the latest explanation of the contest results in our newsletter please, the full one ".repeat(4) }).taskClass).not.toBe("coding");
  });
});

describe("attachmentsInText", () => {
  it("reads image and file tags and removes them", () => {
    const parsed = attachmentsInText('see <attached-image path="/x/a.png" name="a.png" /> and <attached-file path="/x/b.pdf" name="b.pdf" />');
    expect(parsed.attachments).toEqual([{ kind: "image", name: "a.png", path: "/x/a.png" }, { kind: "file", name: "b.pdf", path: "/x/b.pdf" }]);
    expect(parsed.text).not.toContain("attached");
  });

  it("scans an unterminated tag of many repeated characters in linear time", () => {
    const hostile = `<attached-image name=${"=".repeat(50_000)}`;
    const started = performance.now();
    expect(attachmentsInText(hostile)).toEqual({ text: hostile, attachments: [] });
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(attachmentsInText('<attached-file name="n.txt">').attachments).toEqual([{ kind: "file", name: "n.txt" }]);
  });
});

describe("the tier table", () => {
  it("maps every class to a tier the table defines", () => {
    for (const tier of Object.values(CLASS_TIER)) {
      for (const family of Object.values(TIER_TABLE)) expect(family[tier].length).toBeGreaterThan(0);
    }
  });

  it("names patterns, never model ids", () => {
    for (const family of Object.values(TIER_TABLE)) {
      for (const patterns of Object.values(family)) {
        for (const pattern of patterns) expect(pattern).toBeInstanceOf(RegExp);
      }
    }
  });

  it("knows each engine family", () => {
    expect(familyOfModel("claudeAgent", "anything")).toBe("anthropic");
    expect(familyOfModel("piAgent", "anthropic/claude-opus-5")).toBe("anthropic");
    expect(familyOfModel("piAgent", "openai/gpt-6-sol")).toBe("openai");
    expect(familyOfModel("piAgent", "kimi-code/k3")).toBe("moonshot");
    expect(familyOfModel("openai-compat", "llama-4")).toBeNull();
  });
});

describe("modelForTier", () => {
  it("picks per tier on Claude", () => {
    expect(modelForTier(claude, "top", catalog)?.id).toBe("claude-fable-5-1");
    expect(modelForTier(claude, "coding", catalog)?.id).toBe("claude-sonnet-5-5");
    expect(modelForTier(claude, "fast", catalog)?.id).toBe("claude-haiku-4-5");
    expect(modelForTier(claude, "vision", catalog)?.id).toBe("claude-sonnet-5-5");
  });

  it("picks per tier on Codex", () => {
    expect(modelForTier(codex, "top", catalog)?.id).toBe("gpt-6-astra");
    expect(modelForTier(codex, "coding", catalog)?.id).toBe("gpt-5.5-codex");
    expect(modelForTier(codex, "fast", catalog)?.id).toBe("gpt-5.6-luna");
    // the codex model has no image input in the catalogue
    expect(modelForTier(codex, "vision", catalog)?.id).toBe("gpt-6-sol");
  });

  it("takes the largest context for long work", () => {
    expect(modelForTier(grok, "long", catalog)?.id).toBe("grok-4-fast");
  });

  it("falls back on catalogue facts for an unknown family", () => {
    expect(modelForTier(local, "top", catalog)?.id).toBe("local-big");
    expect(modelForTier(local, "fast", catalog)?.id).toBe("local-small");
    expect(modelForTier(local, "vision", catalog)).toBeNull();
  });

  it("never picks a model the catalogue does not list", () => {
    const onlyUnknown: AutoEngine = { ...claude, models: { default: "x", options: [{ id: "claude-unlisted-9", label: "?" }] } };
    expect(modelForTier(onlyUnknown, "top", catalog)).toBeNull();
  });

  it("skips a refused model", () => {
    expect(modelForTier(claude, "top", catalog, [{ instanceId: "claude", model: "claude-fable-5-1" }])?.id).toBe("claude-opus-5-5");
  });
});

describe("pickOrchestrationModel", () => {
  it("takes the strongest model on the bot's own engine and keeps its effort", () => {
    const pick = pickOrchestrationModel({ base: claudeBase, engines: [codex, grok, claude], catalog });
    expect(pick.selection).toEqual({ instanceId: "claude", model: "claude-fable-5-1", effort: "high" });
    expect(pick.reason).toBe("strongest-own");
    expect(pick.role).toBe("orchestration");
    expect(explainPick(pick)).toBe("Auto: Claude Fable 5.1 for this bot, because it is the strongest general model your subscription can run on Claude Code, the engine this bot runs on.");
  });

  it("moves to the next engine the payer can use when the bot's own is not", () => {
    const pick = pickOrchestrationModel({ base: claudeBase, engines: [grok, codex], catalog });
    expect(pick.selection).toEqual({ instanceId: "codex", model: "gpt-6-astra" });
    expect(pick.reason).toBe("strongest-other");
    expect(explainPick(pick)).toContain("the next engine your own key can pay for");
  });

  it("falls back on the base model when nothing is usable", () => {
    const pick = pickOrchestrationModel({ base: claudeBase, engines: [], catalog });
    expect(pick.reason).toBe("base");
    expect(pick.selection).toEqual({ instanceId: "claude", model: "claude-sonnet-5", effort: "high" });
    expect(pick.selection.auto).toBeUndefined();
  });

  it("is deterministic whatever the engine order", () => {
    const one = pickOrchestrationModel({ base: codexBase, engines: [claude, codex, grok], catalog });
    const two = pickOrchestrationModel({ base: codexBase, engines: [grok, codex, claude], catalog });
    expect(one).toEqual(two);
    expect(one.selection.model).toBe("gpt-6-astra");
  });
});

describe("pickWorkerModel", () => {
  it("gives coding to the strong coding model on the bot's engine", () => {
    const pick = pickWorkerModel({ base: codexBase, engines: [claude, codex], catalog, task: { text: "Refactor the parser and fix the failing unit tests" } });
    expect(pick.selection).toEqual({ instanceId: "codex", model: "gpt-5.5-codex" });
    expect(pick.taskClass).toBe("coding");
    expect(explainPick(pick)).toBe("Auto: worker Codex · GPT-5.5 Codex (coding), the coding tier your own key can pay for.");
  });

  it("sends cheap tasks to cheap models", () => {
    const pick = pickWorkerModel({ base: claudeBase, engines: [claude], catalog, task: { text: "Translate this line to Spanish." } });
    expect(pick.selection.model).toBe("claude-haiku-4-5");
    expect(pick.tier).toBe("fast");
  });

  it("sends deep reasoning to the top tier", () => {
    const pick = pickWorkerModel({ base: claudeBase, engines: [claude], catalog, task: { text: "Plan the migration strategy and weigh the trade-offs" } });
    expect(pick.selection.model).toBe("claude-fable-5-1");
  });

  it("uses the target's role", () => {
    const pick = pickWorkerModel({ base: claudeBase, engines: [claude], catalog, task: { text: "Please handle what Marie asked for in this morning's meeting, all of it, end to end, and tell me when it is finished. ".repeat(3), role: "Software engineer" } });
    expect(pick.taskClass).toBe("coding");
  });

  it("climbs to the next tier when no engine has the tier", () => {
    const pick = pickWorkerModel({ base: { instanceId: "ollama", model: "local-small", auto: true }, engines: [local], catalog, task: { text: 'what is this? <attached-image path="/a.png" name="a.png" />' } });
    expect(pick.taskClass).toBe("vision");
    expect(pick.reason).toBe("tier-fallback");
    expect(pick.selection.model).toBe("local-big");
    // the same model as before, and the pick now says no model read the picture
    expect(pick.noPictureReader).toBe(true);
    expect(explainPick(pick)).toContain("No model that reads pictures is available");
  });

  it("keeps a chain of fallbacks that ends on the base model", () => {
    const pick = pickWorkerModel({ base: claudeBase, engines: [claude, codex, grok], catalog, task: { text: "Fix the bug in the parser" } });
    expect(pick.chain[0]).toEqual({ instanceId: "claude", model: "claude-sonnet-5-5" });
    expect(pick.chain.length).toBeLessThanOrEqual(4);
    expect(pick.chain.at(-1)).toEqual({ instanceId: "claude", model: "claude-sonnet-5" });
    expect(nextInChain(pick, pick.chain[0]!)).toEqual(pick.chain[1]);
    expect(nextInChain(pick, pick.chain.at(-1)!)).toBeNull();
  });

  it("never picks an engine the payer cannot use (only what is passed)", () => {
    const pick = pickWorkerModel({ base: claudeBase, engines: [grok], catalog, task: { text: "Refactor the parser" } });
    expect(pick.selection.instanceId).toBe("grok-build");
    expect(pick.chain.every((entry) => entry.instanceId === "grok-build")).toBe(true);
  });
});

// D-20261119-027: a server on this network marks its rows with its own mark
// (`localNetwork`, never `local`: these models run on their server at its own
// address). Auto never picks them, even when the catalogue knows the id the
// row carries, and even when the engine drops the custom mark it also carries.
describe("a server on this network under Auto", () => {
  const rows = [
    { id: "claude-opus-5-5", label: "Demo Large" },
    { id: "claude-haiku-4-5", label: "Demo Fast" },
  ];
  const onNetwork = (mark: Record<string, boolean>): AutoEngine => ({
    instanceId: "compat-demo",
    driverKind: "openai-compat",
    displayName: "Demo server",
    models: {
      default: "claude-opus-5-5",
      options: rows.map((row) => ({ ...row, ...mark })),
    },
  });
  const loopback = onNetwork({ localNetwork: true, custom: true });
  const request = { base: claudeBase, engines: [claude, loopback], catalog };

  it("takes a cloud engine and never one of the server's own rows", () => {
    expect(modelForTier(loopback, "top", catalog)).toBeNull();
    expect(modelForTier(loopback, "fast", catalog)).toBeNull();
    expect(pickOrchestrationModel(request, { text: "hello there" }).selection.instanceId).toBe("claude");
    expect(pickOrchestrationModel(request).selection.instanceId).toBe("claude");
    const worker = pickWorkerModel({ ...request, task: { text: "Sync the tickets from the service desk, export them, then upload the backup to the shared drive." } });
    expect(worker.selection.instanceId).toBe("claude");
    expect(pickEquivalentModel(request, "top")!.chain.every((entry) => entry.instanceId !== "compat-demo")).toBe(true);
  });

  // The rows keep the protection on their own mark: an engine that stopped
  // writing `custom` (a provider's own cloud catalogue, an organization
  // deployment typed by hand) still never hands them to Auto.
  it("skips the rows on the network mark alone, without the custom mark", () => {
    const networkOnly = onNetwork({ localNetwork: true });
    expect(modelForTier(networkOnly, "top", catalog)).toBeNull();
    expect(modelForTier(networkOnly, "fast", catalog)).toBeNull();
    const networkRequest = { base: claudeBase, engines: [claude, networkOnly], catalog };
    expect(pickOrchestrationModel(networkRequest).selection.instanceId).toBe("claude");
    expect(pickWorkerModel({ ...networkRequest, task: { text: "Sync the tickets from the service desk, export them, then upload the backup to the shared drive." } }).selection.instanceId).toBe("claude");
  });

  // #6152: an automatic per-turn pick also skips a row marked local, not
  // only a row marked localNetwork.
  it("skips a row marked local, the same way as a network row", () => {
    const marked = onNetwork({ local: true });
    expect(modelForTier(marked, "top", catalog)).toBeNull();
    expect(modelForTier(marked, "fast", catalog)).toBeNull();
    const localRequest = { base: claudeBase, engines: [claude, marked], catalog };
    expect(pickOrchestrationModel(localRequest).selection.instanceId).toBe("claude");
    const worker = pickWorkerModel({ ...localRequest, task: { text: "Sync the tickets from the service desk, export them, then upload the backup to the shared drive." } });
    expect(worker.selection.instanceId).toBe("claude");
    expect(worker.chain.every((entry) => entry.instanceId !== "compat-demo")).toBe(true);
  });
});

describe("helpers", () => {
  it("orders engines own first, then the fixed order, then by id", () => {
    expect(orderEngines([local, grok, codex, claude], "ollama").map((engine) => engine.instanceId)).toEqual(["ollama", "claude", "codex", "grok-build"]);
  });

  // #4329 lot 5: Auto follows "Runs with" as the resolver does: a default
  // moves only the candidates of its own provider
  describe("Runs with under Auto", () => {
    const piOpenai: AutoEngine = { instanceId: "pi", driverKind: "piAgent", displayName: "pi", models: { default: "openai/gpt-6-astra", options: [{ id: "openai/gpt-6-astra", label: "GPT-6 Astra" }] } };
    const piClaude: AutoEngine = { instanceId: "pi", driverKind: "piAgent", displayName: "pi", models: { default: "anthropic/claude-opus-5-5", options: [{ id: "anthropic/claude-opus-5-5", label: "Claude Opus 5.5" }] } };
    const grokBase = { instanceId: "grok-build", model: "grok-4.7", auto: true as const };
    const chainOf = (pi: AutoEngine, harness?: { bot?: string | null; byProvider?: Record<string, string> }) =>
      pickEquivalentModel({ base: grokBase, engines: [grok, claude, codex, pi], catalog, ...(harness ? { harness } : {}) }, "top")!.chain.map((entry) => entry.instanceId);

    it("puts the provider's chosen engine right after the bot's own", () => {
      expect(chainOf(piOpenai, { byProvider: { openai: "piAgent" } })).toEqual(["grok-build", "pi", "claude"]);
    });

    it("never moves another provider's candidates", () => {
      // OpenAI runs with pi: a Claude model on pi keeps its place
      expect(chainOf(piClaude, { byProvider: { openai: "piAgent" } })).toEqual(chainOf(piClaude));
      // OpenRouter runs with pi: nothing of OpenAI or Claude moves
      expect(chainOf(piOpenai, { byProvider: { openrouter: "piAgent" } })).toEqual(chainOf(piOpenai));
      expect(chainOf(piOpenai)).toEqual(["grok-build", "claude", "codex"]);
    });

    it("puts the bot's own choice first, whatever the provider", () => {
      expect(chainOf(piClaude, { bot: "piAgent", byProvider: { anthropic: "claudeAgent" } })).toEqual(["grok-build", "pi", "claude"]);
    });
  });

  it.each([
    "This model is not available to the selected ChatGPT plan.",
    "400 invalid_request: model 'gpt-5.9-sol' does not exist",
    "Unknown model: claude-opus-9",
    "error: model_not_found",
    "Your account does not have access to model claude-fable-5-1",
    "You are not permitted to use this model",
  ])("recognizes a real model refusal: %s", (message) => {
    expect(isModelRefusal(message)).toBe(true);
  });

  it.each([
    "The model returned an invalid tool call",
    "model output was not valid JSON: invalid",
    "the model is overloaded, unknown error",
    "Grok could not confirm the selected model",
    "rate limit reached for model gpt-6-sol, try again later",
    "fetch failed: ECONNRESET",
    "The model is not available right now due to high demand",
  ])("does not take a transient failure for a refusal: %s", (message) => {
    expect(isModelRefusal(message)).toBe(false);
  });

  it("drops the Auto flag from a concrete selection", () => {
    expect(concrete({ instanceId: "a", model: "b", auto: true })).toEqual({ instanceId: "a", model: "b" });
  });
});

describe("with the shipped catalogue and the drivers' own model lists", () => {
  const snapshot = JSON.parse(readFileSync(join(import.meta.dirname, "..", "model-catalog", "models-dev.snapshot.json"), "utf8")) as { providers: unknown };
  const providers = unpackCatalog(snapshot.providers) as Record<string, { models: Record<string, { name: string; reasoning: boolean; modalities: { input: string[] }; limit?: { context: number }; cost?: { input?: number; output?: number }; release_date?: string }> }>;
  const real: CatalogLookup = (driver, id) => {
    const provider = { claudeAgent: "anthropic", codex: "openai", grokAgent: "xai" }[driver];
    const row = provider ? providers[provider]?.models[bareModelId(id)] : undefined;
    return row ? { name: row.name, reasoning: row.reasoning, vision: row.modalities.input.includes("image"), context: row.limit?.context, costInput: row.cost?.input, costOutput: row.cost?.output, releaseDate: row.release_date } : undefined;
  };
  const claudeReal: AutoEngine = { ...claude, models: { default: "claude-sonnet-5", options: claude.models.options.filter((option) => option.id !== "claude-unlisted-9") } };

  it("picks Claude Fable 5.2, the newest Fable, from the Claude engine's shipped list (#3256)", () => {
    const shipped: AutoEngine = { ...claude, models: { default: STATIC_CLAUDE_MODELS.default, options: STATIC_CLAUDE_MODELS.options.map(({ id, label }) => ({ id, label })) } };
    const pick = pickOrchestrationModel({ base: claudeBase, engines: [shipped], catalog: real });
    expect(pick.selection.model).toBe("claude-fable-5-2");
    expect(pick.modelLabel).toBe("Claude Fable 5.2");
  });

  it("picks Claude Fable 5.1 to orchestrate a Claude bot, Opus 5.5 when Fable is not listed", () => {
    expect(pickOrchestrationModel({ base: claudeBase, engines: [claudeReal], catalog: real }).modelLabel).toBe("Claude Fable 5.1");
    const noFable: AutoEngine = { ...claudeReal, models: { default: "claude-sonnet-5", options: claudeReal.models.options.filter((option) => !option.id.includes("fable")) } };
    expect(pickOrchestrationModel({ base: claudeBase, engines: [noFable], catalog: real }).modelLabel).toBe("Claude Opus 5.5");
  });

  it("never picks a Codex row marked availability unverified, nor a variant before a plain model", () => {
    const codexReal: AutoEngine = { instanceId: "codex", driverKind: "codex", displayName: "Codex", via: "subscription", models: STATIC_CODEX_MODELS };
    const top = modelForTier(codexReal, "top", real);
    expect(top?.id).toBe("gpt-5.6-sol");
    for (const tier of ["top", "coding", "fast", "long", "vision"] as const) {
      expect(modelForTier(codexReal, tier, real)?.label ?? "").not.toMatch(/unverified/i);
    }
    // A newer variant does not outrank an older plain model; it is used
    // only when nothing plainer is listed.
    const variants: CatalogLookup = (driver, id) => bareModelId(id) === "gpt-6-sol-pro"
      ? { name: "GPT-6 Sol Pro", reasoning: true, vision: true, context: 1_050_000, costInput: 20, costOutput: 80, releaseDate: "2026-10-01" }
      : real(driver, id);
    const withVariant: AutoEngine = { ...codexReal, models: { default: "gpt-5.6-sol", options: [{ id: "gpt-6-sol-pro", label: "Sol Pro" }, { id: "gpt-5.6-sol", label: "Sol" }] } };
    expect(modelForTier(withVariant, "top", variants)?.id).toBe("gpt-5.6-sol");
    const onlyVariant: AutoEngine = { ...codexReal, models: { default: "gpt-6-sol-pro", options: [{ id: "gpt-6-sol-pro", label: "Sol Pro" }] } };
    expect(modelForTier(onlyVariant, "top", variants)?.id).toBe("gpt-6-sol-pro");
  });

  it("picks Haiku for a quick task", () => {
    expect(pickWorkerModel({ base: claudeBase, engines: [claudeReal], catalog: real, task: { text: "rename these files" } }).selection.model).toBe("claude-haiku-4-5");
  });
});

describe("the fast model (#1209)", () => {
  const fastLocal: AutoEngine = {
    ...local,
    fast: { id: "local-fast", label: "Local Fast" },
    models: { default: "local-small", options: [{ id: "local-fast", label: "Local Fast", custom: true }] },
  };
  const base = { ...claudeBase, fast: { instanceId: "ollama", model: "local-fast" } };
  const request = { base, engines: [claude, fastLocal], catalog };

  it("runs a quick turn on the fast model and keeps the larger one behind it", () => {
    const pick = pickOrchestrationModel(request, { text: "hello there" });
    expect(pick.selection).toEqual({ instanceId: "ollama", model: "local-fast" });
    expect(pick.reason).toBe("fast");
    expect(pick.chain[0]).toEqual({ instanceId: "ollama", model: "local-fast" });
    expect(pick.chain.length).toBeGreaterThan(1);
    expect(explainPick(pick)).toContain("Local Fast");
  });
  it("keeps reasoning on the larger model", () => {
    const pick = pickOrchestrationModel(request, { text: "Design the architecture for the new billing flow and weigh the trade-offs of each option before we decide." });
    expect(pick.selection.instanceId).toBe("claude");
    expect(pickOrchestrationModel(request).selection.instanceId).toBe("claude");
  });
  it("runs light parallel subtasks on the fast model and heavy ones on the tier's model", () => {
    const light = pickWorkerModel({ ...request, task: { text: "Sync the tickets from the service desk, export them, then upload the backup to the shared drive." } });
    expect(light.selection.model).toBe("local-fast");
    expect(light.role).toBe("worker");
    const heavy = pickWorkerModel({ ...request, task: { text: "Refactor the session store so the tests stop flaking, then fix the bug in server/store.ts." } });
    expect(heavy.selection.instanceId).toBe("claude");
  });
  it("falls back when the engine does not offer it or a refusal took it out", () => {
    expect(pickOrchestrationModel({ ...request, engines: [claude] }, { text: "hello there" }).selection.instanceId).toBe("claude");
    expect(pickOrchestrationModel({ ...request, skip: [{ instanceId: "ollama", model: "local-fast" }] }, { text: "hello there" }).selection.instanceId).toBe("claude");
  });
});

describe("the person's own turn runs on the tier its words ask for (2026-10-29)", () => {
  const request = { base: claudeBase, engines: [claude, codex, grok], catalog };
  const scenarios: Array<[string, string, Parameters<typeof pickOrchestrationModel>[1], AutoEngine["models"]["options"][number]["id"], string]> = [
    // name, expected tier, the words, expected model, what the sentence says
    ["a greeting", "fast", { text: "hello there" }, "claude-haiku-4-5", "quick question"],
    ["a lookup", "fast", { text: "Translate this line to Spanish." }, "claude-haiku-4-5", "quick question"],
    // The family's vision row (TIER_TABLE) names Sonnet first, as for a worker.
    ["an image", "vision", { text: 'What is wrong here? <attached-image path="/a/shot.png" name="shot.png" />' }, "claude-sonnet-5-5", "this image"],
    ["a long document", "long", { text: "Summarize the quarterly report and list the three risks it names for the board." }, "claude-sonnet-5-5", "long reading"],
    ["a huge paste", "long", { text: "x ".repeat(40_000) }, "claude-sonnet-5-5", "long reading"],
    ["a hard question", "top", { text: "Design the architecture for the new billing flow and weigh the trade-offs of each option before we decide." }, "claude-fable-5-1", "strongest general model"],
    ["coding", "top", { text: "Refactor the session store so the tests stop flaking, then fix the bug in server/store.ts." }, "claude-fable-5-1", "strongest general model"],
    ["tool-heavy work", "top", { text: "Sync the tickets from the service desk, export them, then upload the backup to the shared drive." }, "claude-fable-5-1", "strongest general model"],
    ["a letter", "top", { text: "Write a letter to the landlord about the broken heater." }, "claude-fable-5-1", "strongest general model"],
  ];
  it.each(scenarios)("%s runs on the %s tier", (_name, tier, task, model, says) => {
    const pick = pickOrchestrationModel(request, task);
    expect(pick.role).toBe("orchestration");
    expect(pick.tier).toBe(tier);
    expect(pick.selection).toMatchObject({ instanceId: "claude", model });
    expect(pick.taskClass).toBeDefined();
    expect(explainPick(pick)).toContain(says);
  });
  it("keeps the strongest model for the preview, with no words to read", () => {
    expect(pickOrchestrationModel(request).selection.model).toBe("claude-fable-5-1");
  });
  it("keeps the base effort on the bot's own engine whatever the tier", () => {
    expect(pickOrchestrationModel(request, { text: "hello there" }).selection.effort).toBe("high");
  });
  it("climbs from the fast tier toward the strongest model, never down", () => {
    const pick = pickOrchestrationModel(request, { text: "hello there" });
    expect(pick.chain[0]).toEqual({ instanceId: "claude", model: "claude-haiku-4-5" });
    const next = nextInChain(pick, pick.chain[0]!);
    expect(next).not.toBeNull();
    expect(tierOfModel("claudeAgent", next!.model)).not.toBe("fast");
  });
  it("leaves a model that cannot read images out of an image turn", () => {
    const pick = pickOrchestrationModel({ base: codexBase, engines: [codex], catalog }, { text: 'Look at this <attached-image path="/a/shot.png" name="shot.png" />' });
    expect(pick.tier).toBe("vision");
    expect(pick.selection.model).not.toBe("gpt-5.5-codex");
    expect(FACTS[bareModelId(pick.selection.model)]!.vision).toBe(true);
  });
  it("still prefers the fast model set for the bot on a quick turn", () => {
    const fastLocal: AutoEngine = { ...local, fast: { id: "local-small", label: "Local Small" } };
    const pick = pickOrchestrationModel({ base: { ...claudeBase, fast: { instanceId: "ollama", model: "local-small" } }, engines: [claude, fastLocal], catalog }, { text: "hello there" });
    expect(pick.reason).toBe("fast");
    expect(pick.taskClass).toBe("quick");
    expect(pick.selection).toEqual({ instanceId: "ollama", model: "local-small" });
  });
  it("falls back to the closest tier when no engine has the one asked", () => {
    const noHaiku: AutoEngine = { ...claude, models: { ...claude.models, options: claude.models.options.filter((option) => !/haiku/.test(option.id)) } };
    const pick = pickOrchestrationModel({ base: claudeBase, engines: [noHaiku], catalog }, { text: "hello there" });
    // Sonnet is the second fast pattern of the family: still the fast tier.
    expect(pick.tier).toBe("fast");
    expect(pick.selection.model).toBe("claude-sonnet-5-5");
    const onlyTop: AutoEngine = { ...claude, models: { ...claude.models, options: [{ id: "claude-fable-5-1", label: "Claude Fable 5.1" }] } };
    const climbed = pickOrchestrationModel({ base: claudeBase, engines: [onlyTop], catalog }, { text: "hello there" });
    expect(climbed.reason).toBe("tier-fallback");
    expect(climbed.selection.model).toBe("claude-fable-5-1");
  });
});

describe("#1154: the same tier on another engine", () => {
  it("reads the tier a model stands for", () => {
    expect(tierOfModel("grokAgent", "grok-4.7")).toBe("top");
    expect(tierOfModel("grokAgent", "grok-4-fast")).toBe("fast");
    expect(tierOfModel("claudeAgent", "claude-opus-5")).toBe("top");
    expect(tierOfModel("claudeAgent", "claude-sonnet-5")).toBe("coding");
    expect(tierOfModel("claudeAgent", "claude-haiku-4-5")).toBe("fast");
    expect(tierOfModel("openai-compat", "local-big")).toBeNull();
  });

  it("picks the payer's engine model of that tier, or nothing", () => {
    const base = { instanceId: "grok-build", model: "grok-4.7" };
    const top = pickEquivalentModel({ base, engines: [claude], catalog }, "top");
    expect(top?.selection).toEqual({ instanceId: "claude", model: "claude-fable-5-1" });
    const fast = pickEquivalentModel({ base, engines: [claude], catalog }, "fast");
    expect(fast?.selection.model).toBe("claude-haiku-4-5");
    expect(pickEquivalentModel({ base, engines: [], catalog }, "top")).toBeNull();
  });
});

describe("pickVoiceModel", () => {
  it("runs a call turn on the fast tier of the bot's own engine, pinned or Auto", () => {
    const pinned = { instanceId: "claude", model: "claude-fable-5-1", effort: "high" as const };
    expect(pickVoiceModel({ base: pinned, engines: [codex, grok, claude], catalog })?.selection).toEqual({ instanceId: "claude", model: "claude-haiku-4-5", effort: "high" });
    expect(pickVoiceModel({ base: claudeBase, engines: [claude], catalog })?.tier).toBe("fast");
  });

  it("takes the bot's own fast model first", () => {
    const base = { ...claudeBase, fast: { instanceId: "grok-build", model: "grok-4-fast" } };
    const engines = [claude, { ...grok, fast: { id: "grok-4-fast", label: "Grok 4 Fast" } }];
    expect(pickVoiceModel({ base, engines, catalog })?.selection).toEqual({ instanceId: "grok-build", model: "grok-4-fast" });
  });

  it("goes to another engine's fast model only when its own has none, and keeps the model when none has one", () => {
    const noFast: AutoEngine = { ...claude, models: { default: "claude-fable-5-1", options: [{ id: "claude-fable-5-1", label: "Claude Fable 5.1" }] } };
    expect(pickVoiceModel({ base: claudeBase, engines: [noFast, grok], catalog })?.selection.model).toBe("grok-4-fast");
    expect(pickVoiceModel({ base: claudeBase, engines: [noFast], catalog })).toBeNull();
  });

  // 2026-11-02 (the maintainer's call on a Grok 4.7 Fast bot): models.dev has no row for
  // "grok-4.7-build-fast", so the own engine looked fast-less and the call
  // went to Codex, whose ChatGPT usage limit came back as the bot's error.
  it("keeps a Grok-engine bot on its own fast model even when the catalogue does not list it", () => {
    const grokCli: AutoEngine = {
      instanceId: "grok", driverKind: "grokAgent", displayName: "Grok", effortLevels: ["low", "medium", "high"],
      models: { default: "grok-4.7", options: [{ id: "grok-4.7", label: "Grok 4.7" }, { id: "grok-4.7-build-fast", label: "Grok 4.7 Fast" }] },
    };
    const engines = [grokCli, codex, claude];
    const onFast = pickVoiceModel({ base: { instanceId: "grok", model: "grok-4.7-build-fast" }, engines, catalog });
    expect(onFast?.selection).toEqual({ instanceId: "grok", model: "grok-4.7-build-fast" });
    const onTop = pickVoiceModel({ base: { instanceId: "grok", model: "grok-4.7", effort: "high" }, engines, catalog });
    expect(onTop?.selection).toEqual({ instanceId: "grok", model: "grok-4.7-build-fast", effort: "high" });
    // a catalogued fast model of the engine still wins
    expect(pickVoiceModel({ base: { instanceId: "grok-build", model: "grok-4.7" }, engines: [grok, codex], catalog })?.selection.model).toBe("grok-4-fast");
  });

  // #4886 (2026-11-18): a bot pinned on Grok 4.7 called on Claude Haiku, which
  // the organization's plan refused (HTTP 403). A pinned bot's call turn or
  // wake takes a fast model of its own engine only, never another engine's.
  it("keeps a pinned bot's fast pick on its own engine, never another engine's fast tier", () => {
    const grokNoFast: AutoEngine = {
      instanceId: "grok", driverKind: "grokAgent", displayName: "Grok", effortLevels: ["low", "medium", "high", "xhigh"],
      models: { default: "grok-4.7", options: [{ id: "grok-4.7", label: "Grok 4.7" }] },
    };
    const pinned = { instanceId: "grok", model: "grok-4.7", effort: "xhigh" as const };
    expect(pickVoiceModel({ base: pinned, engines: [grokNoFast, claude, codex], catalog })).toBeNull();
    // the bot's own fast model set on another engine is not taken either
    const withFast = { ...pinned, fast: { instanceId: "claude", model: "claude-haiku-4-5" } };
    const claudeFast = { ...claude, fast: { id: "claude-haiku-4-5", label: "Claude Haiku 4.5" } };
    expect(pickVoiceModel({ base: withFast, engines: [grokNoFast, claudeFast], catalog })).toBeNull();
    // its own engine's fast model is still picked
    const grokFast: AutoEngine = { ...grokNoFast, models: { default: "grok-4.7", options: [...grokNoFast.models.options, { id: "grok-4.7-build-fast", label: "Grok 4.7 Fast" }] } };
    expect(pickVoiceModel({ base: pinned, engines: [grokFast, claude], catalog })?.selection).toEqual({ instanceId: "grok", model: "grok-4.7-build-fast", effort: "xhigh" });
  });
});


describe("active fallback chain", () => {
  it("never appends an old base model that was switched off or refused", () => {
    const withoutBase = { ...claude, models: { ...claude.models, options: claude.models.options.filter((option) => option.id !== claudeBase.model) } };
    const off = pickWorkerModel({ base: claudeBase, engines: [withoutBase, codex], catalog, task: { text: "Fix the parser" } });
    expect(off.chain).not.toContainEqual({ instanceId: claudeBase.instanceId, model: claudeBase.model });
    const refused = pickWorkerModel({ base: claudeBase, engines: [claude, codex], catalog, skip: [{ instanceId: claudeBase.instanceId, model: claudeBase.model }], task: { text: "Fix the parser" } });
    expect(refused.chain).not.toContainEqual({ instanceId: claudeBase.instanceId, model: claudeBase.model });
  });
});

describe("Google's Pro is the top model, not a variant", () => {
  const google: AutoEngine = {
    instanceId: "gemini",
    driverKind: "geminiAgent",
    displayName: "Gemini",
    models: { default: "gemini-3-flash", options: [{ id: "gemini-3-pro", label: "Gemini 3 Pro" }, { id: "gemini-3-flash", label: "Gemini 3 Flash" }] },
  };
  const googleCatalog: CatalogLookup = (_driver, id) => ({
    "gemini-3-pro": { name: "Gemini 3 Pro", reasoning: true, vision: true, context: 1_000_000, costInput: 2, costOutput: 12, releaseDate: "2026-06-01" },
    "gemini-3-flash": { name: "Gemini 3 Flash", reasoning: true, vision: true, context: 1_000_000, costInput: 0.3, costOutput: 2.5, releaseDate: "2026-06-01" },
  } as Record<string, CatalogFacts>)[bareModelId(id)];

  it("keeps -pro next to Flash for the top tier", () => {
    expect(modelForTier(google, "top", googleCatalog)?.id).toBe("gemini-3-pro");
  });

  it("still treats -pro as a variant on other families", () => {
    const other: AutoEngine = { ...claude, models: { default: "claude-opus-5-5", options: [{ id: "claude-opus-5-5", label: "Claude Opus 5.5" }, { id: "claude-opus-5-5-pro", label: "Pro" }] } };
    const cat: CatalogLookup = (d, id) => (bareModelId(id) === "claude-opus-5-5-pro" ? { ...FACTS["claude-opus-5-5"]!, name: "Pro" } : catalog(d, id));
    expect(modelForTier(other, "top", cat)?.id).toBe("claude-opus-5-5");
  });
});

describe("a class the decision model read (#8129)", () => {
  const request = { base: claudeBase, engines: [claude, codex, grok], catalog };
  const greeting = "hello there";
  const image = 'What is wrong here? <attached-image path="/a/shot.png" name="shot.png" />';

  it("stands in for the keyword scores, with its own signal", () => {
    expect(classifyTask({ text: greeting }).taskClass).toBe("quick");
    expect(classifyTask({ text: greeting, decidedClass: "reasoning" })).toEqual({ taskClass: "reasoning", signals: [DECISION_MODEL_SIGNAL], decided: true });
    // the keywords say coding; the decision model's reading is followed
    expect(classifyTask({ text: "Refactor the parser and fix the failing test", decidedClass: "quick" }).taskClass).toBe("quick");
  });

  it("never replaces a fact: an attached image stays vision, a very large request stays large context", () => {
    expect(classifyTask({ text: image, decidedClass: "quick" })).toEqual({ taskClass: "vision", signals: ["image attachment (1)"], pictures: true });
    expect(classifyTask({ text: "x ".repeat(40_000), decidedClass: "quick" }).taskClass).toBe("large-context");
    expect(classifyTask({ text: "read these", attachments: [{ kind: "file", name: "a.bin", bytes: 500 * 1024 }], decidedClass: "quick" }).taskClass).toBe("large-context");
  });

  it("leaves the keywords in charge without a reading, or with one that is no class", () => {
    const text = "Refactor the parser and fix the failing test";
    expect(classifyTask({ text })).toEqual(classifyTask({ text, decidedClass: undefined }));
    expect(classifyTask({ text, decidedClass: "poetry" as never }).taskClass).toBe("coding");
    expect(classifyTask({ text, decidedClass: "large-context" }).taskClass).toBe("coding");
    expect(classifyTask({ text }).decided).toBeUndefined();
  });

  it("says which requests have words to ask about", () => {
    expect(wordsToClassify({ text: "  hello there  " })).toBe("hello there");
    expect(wordsToClassify({ text: image })).toBeNull();
    expect(wordsToClassify({ text: "x ".repeat(40_000) })).toBeNull();
    expect(wordsToClassify({ text: "   " })).toBeNull();
    expect(wordsToClassify({ text: 'see <attached-file path="/a/notes.txt" name="notes.txt" />' })).toBe("see");
  });

  it("moves the person's own turn to the tier of the class read, and the sentence says who read it", () => {
    const byWords = pickOrchestrationModel(request, { text: greeting });
    expect(byWords.tier).toBe("fast");
    expect(byWords.classifiedBy).toBeUndefined();
    expect(explainPick(byWords)).not.toContain(DECISION_MODEL_NOTE);
    const decided = pickOrchestrationModel(request, { text: greeting, decidedClass: "reasoning" });
    expect(decided).toMatchObject({ tier: "top", taskClass: "reasoning", classifiedBy: "decider" });
    expect(decided.selection).toMatchObject({ instanceId: "claude", model: "claude-fable-5-1" });
    expect(explainPick(decided)).toBe(`${explainPick({ ...decided, classifiedBy: undefined })} ${DECISION_MODEL_NOTE}`);
    // the task's record keeps it, so the renderer can say it in the person's language
    expect(autoModelRecord(decided, 1).classifiedBy).toBe("decider");
    expect(autoModelRecord(byWords, 1)).not.toHaveProperty("classifiedBy");
    const quick = pickOrchestrationModel(request, { text: "Design the architecture for the new billing flow and weigh the trade-offs.", decidedClass: "quick" });
    expect(quick).toMatchObject({ tier: "fast", taskClass: "quick", classifiedBy: "decider" });
  });

  it("moves handed-out work the same way, the bot's fast model included", () => {
    const text = "Plan the migration strategy and weigh the trade-offs";
    expect(pickWorkerModel({ ...request, task: { text } }).taskClass).toBe("reasoning");
    const decided = pickWorkerModel({ ...request, task: { text, decidedClass: "coding" } });
    expect(decided).toMatchObject({ role: "worker", taskClass: "coding", tier: "coding", classifiedBy: "decider" });
    expect(explainPick(decided)).toContain("(coding)");
    expect(explainPick(decided).endsWith(DECISION_MODEL_NOTE)).toBe(true);
    const fastLocal: AutoEngine = {
      instanceId: "ollama", driverKind: "ollama", displayName: "Ollama", via: "server",
      fast: { id: "local-fast", label: "Local Fast" },
      models: { default: "local-small", options: [{ id: "local-fast", label: "Local Fast", custom: true }] },
    };
    const fast = pickWorkerModel({
      base: { ...claudeBase, fast: { instanceId: "ollama", model: "local-fast" } }, engines: [claude, fastLocal], catalog,
      task: { text, decidedClass: "quick" },
    });
    expect(fast).toMatchObject({ reason: "fast", taskClass: "quick", classifiedBy: "decider" });
  });

  it("keeps an image turn on a model that reads images whatever was read", () => {
    const pick = pickOrchestrationModel(request, { text: image, decidedClass: "quick" });
    expect(pick).toMatchObject({ tier: "vision", taskClass: "vision" });
    expect(pick.classifiedBy).toBeUndefined();
  });
});
