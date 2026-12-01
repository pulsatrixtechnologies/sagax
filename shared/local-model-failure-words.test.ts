import { describe, expect, it } from "vitest";
import en from "../src/locales/en.json" with { type: "json" };
import fr from "../src/locales/fr.json" with { type: "json" };
import {
  LOCAL_MODEL_FAILURE_EN,
  LOCAL_MODEL_FAILURE_KEYS,
  LOCAL_MODEL_SAID_KEY,
  localModelFailureIn,
  localModelFailureSentenceKey,
  localModelFailureWords,
  type LocalModelFailureKind,
} from "./local-model-failure-words.ts";

/** The app's `t` and the server's `personWord` in one: one catalog, `{name}`
 * filled from `vars`. */
const say = (pack: Record<string, string>) =>
  (key: string, vars?: Record<string, string>) => {
    const text = pack[key] ?? key;
    return vars ? text.replace(/\{(\w+)\}/g, (all, name: string) => (name in vars ? vars[name]! : all)) : text;
  };

const EN = en as Record<string, string>;
const FR = fr as Record<string, string>;
const KINDS = Object.keys(LOCAL_MODEL_FAILURE_EN) as LocalModelFailureKind[];

describe("a local model's failure words come from one table", () => {
  it("keeps every stored sentence equal to its English catalog line", () => {
    for (const kind of KINDS) expect(EN[LOCAL_MODEL_FAILURE_KEYS[kind]], kind).toBe(LOCAL_MODEL_FAILURE_EN[kind]);
    // Reading the stored line back in English says it right back: no second table.
    for (const kind of KINDS) {
      expect(localModelFailureIn(localModelFailureSentenceKey(LOCAL_MODEL_FAILURE_EN[kind])!, say(EN)), kind)
        .toBe(LOCAL_MODEL_FAILURE_EN[kind]);
    }
  });

  it("keeps the server's own reason in the line, and reads it back whole", () => {
    const stored = localModelFailureWords("down", "upstream unreachable");
    expect(stored).toBe(`${LOCAL_MODEL_FAILURE_EN.down} (the local server said: "upstream unreachable")`);
    expect(localModelFailureSentenceKey(stored)).toEqual({ key: LOCAL_MODEL_FAILURE_KEYS.down, said: "upstream unreachable" });
    expect(localModelFailureIn(localModelFailureSentenceKey(stored)!, say(EN))).toBe(stored);
  });

  it("says each failure in French, with no dash and no leftover placeholder", () => {
    const sayFr = say(FR);
    for (const kind of KINDS) {
      const line = localModelFailureIn(localModelFailureSentenceKey(LOCAL_MODEL_FAILURE_EN[kind])!, sayFr);
      expect(line, kind).not.toBe(LOCAL_MODEL_FAILURE_EN[kind]);
      expect(line, kind).not.toMatch(/[–—]/);
      expect(line, kind).toMatch(/[Rr]éessaie/);
      expect(line, kind).not.toMatch(/\{\w+\}/);
    }
    expect(localModelFailureIn(localModelFailureSentenceKey(LOCAL_MODEL_FAILURE_EN.down)!, sayFr))
      .toContain("Le modèle local ne répond pas");
  });

  it("keeps the server's own reason untranslated, and says the wrapper in French", () => {
    const stored = localModelFailureWords("down", "queue timeout");
    const line = localModelFailureIn(localModelFailureSentenceKey(stored)!, say(FR));
    expect(line).toContain("queue timeout");
    expect(line).toContain("(le serveur local a dit : « queue timeout »)");
    expect(line.startsWith(FR[LOCAL_MODEL_FAILURE_KEYS.down])).toBe(true);
  });

  it("recognises nothing else, so another cause keeps its own words", () => {
    expect(localModelFailureSentenceKey("")).toBeNull();
    expect(localModelFailureSentenceKey("upstream HTTP 502: upstream unreachable")).toBeNull();
    expect(localModelFailureSentenceKey(`${LOCAL_MODEL_FAILURE_EN.busy}, or something else`)).toBeNull();
    expect(localModelFailureSentenceKey(`${LOCAL_MODEL_FAILURE_EN.down} (the local server said: "x"`)).toBeNull();
  });

  it("names one catalog key per kind, each one shipped and each one read", () => {
    const keys = new Set([...Object.values(LOCAL_MODEL_FAILURE_KEYS), LOCAL_MODEL_SAID_KEY]);
    expect(keys.size).toBe(KINDS.length + 1);
    for (const key of keys) {
      expect(EN[key], key).toBeTruthy();
      expect(FR[key], key).toBeTruthy();
    }
    expect(EN[LOCAL_MODEL_SAID_KEY]).toContain("{said}");
    expect(FR[LOCAL_MODEL_SAID_KEY]).toContain("{said}");
  });
});
