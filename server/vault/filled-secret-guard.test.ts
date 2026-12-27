import { afterEach, describe, expect, it } from "vitest";

import { REDACTED_CREDENTIAL } from "./credential-fill.ts";
import { noteFilledSecret, redactFilledSecrets, resetFilledSecrets, setFilledSecretClock } from "./filled-secret-guard.ts";
import { redactSecretsInText } from "../redact.ts";

const SECRET = "p@ss-w0rd-sample";

afterEach(() => {
  resetFilledSecrets();
});

describe("filled secrets stay out of a prompt and a journal", () => {
  it("replaces the value and a URL encoding, and ignores another string", () => {
    noteFilledSecret(SECRET);
    expect(redactFilledSecrets(`filled ${SECRET} then stopped`)).toBe(`filled ${REDACTED_CREDENTIAL} then stopped`);
    expect(redactFilledSecrets(`q=${encodeURIComponent(SECRET)}`)).toBe(`q=${REDACTED_CREDENTIAL}`);
    expect(redactFilledSecrets("an ordinary sentence")).toBe("an ordinary sentence");
  });

  it("is removed by the server scrub the journal and the tool text use", () => {
    noteFilledSecret(SECRET);
    const journal = `The page showed ${SECRET} in the field.`;
    expect(redactSecretsInText(journal)).toBe(`The page showed ${REDACTED_CREDENTIAL} in the field.`);
    expect(redactSecretsInText(journal)).not.toContain(SECRET);
  });

  it("is wired into the shared held scrubber, so a short filled value is scrubbed too", () => {
    const short = "ab12";
    noteFilledSecret(short);
    expect(redactSecretsInText(`code ${short}`)).toBe(`code ${REDACTED_CREDENTIAL}`);
  });

  const M = REDACTED_CREDENTIAL;

  it("masks a short filled value as a whole word, never as a part of another one", () => {
    noteFilledSecret("test");
    noteFilledSecret("2026");
    expect(redactFilledSecrets("testing the test")).toBe(`testing the ${M}`);
    expect(redactFilledSecrets("the latest contest, tested in 20261224 and 2026")).toBe(`the latest contest, tested in 20261224 and ${M}`);
    expect(redactFilledSecrets("étest testé test")).toBe(`étest testé ${M}`);
    for (const [text, masked] of [["test", M], ["\"test\"", `"${M}"`], ["pw=test&x", `pw=${M}&x`], ["a_test_b", `a_${M}_b`], ["test1", `${M}1`], ["v2026x", `v${M}x`], ["testtest", `${M}${M}`], ["test2026", `${M}${M}`]] as const) {
      expect(redactFilledSecrets(text), text).toBe(masked);
    }
  });

  it("masks it right after an escape that ends in a letter or a digit", () => {
    noteFilledSecret("test");
    noteFilledSecret("2026");
    for (const lead of ["\\n", "\\t", "\\x0a", "\\u000a", "%0A", "%3D", "%253D", "=3D", "\u001b[31m", "\u001b[0;1m", "\\x1b[31m", "\\u001b[0m", "\\033[1m", "\\e[1m"]) {
      expect(redactFilledSecrets(`a${lead}test b`), JSON.stringify(lead)).toBe(`a${lead}${M} b`);
      expect(redactFilledSecrets(`a${lead}2026 b`), JSON.stringify(lead)).toBe(`a${lead}${M} b`);
    }
  });

  it("still masks everywhere a value that is no ordinary word, a long one, and every encoding", () => {
    noteFilledSecret("ab12");
    noteFilledSecret("p@ss");
    noteFilledSecret("correcthorsebatt");
    noteFilledSecret("12345678");
    expect(redactFilledSecrets("xab12y zp@ssz xcorrecthorsebattery 9123456780")).toBe(`x${M}y z${M}z x${M}ery 9${M}0`);
    noteFilledSecret("wordly");
    for (const form of [Buffer.from("wordly").toString("base64"), Buffer.from("wordly").toString("hex")]) {
      expect(redactFilledSecrets(`x${form}x`), form).toBe(`x${M}x`);
    }
  });

  it("does not leave two values readable because one follows the other", () => {
    noteFilledSecret("orchard");
    noteFilledSecret("lantern");
    expect(redactFilledSecrets("login orchardlantern now")).toBe(`login ${M}${M} now`);
    noteFilledSecret("orch");
    expect(redactFilledSecrets("login orchard now")).toBe(`login ${M} now`);
  });

  it("does not keep a value that was never used to fill", () => {
    expect(redactSecretsInText(`The page showed ${SECRET} in the field.`)).toContain(SECRET);
  });

  it("keeps more than a few dozen values in use, and drops one only after a day unused", () => {
    let now = 1_000_000;
    setFilledSecretClock(() => now);
    noteFilledSecret(SECRET);
    for (let i = 0; i < 100; i += 1) noteFilledSecret(`other-secret-value-${i}`);
    expect(redactFilledSecrets(`x ${SECRET}`)).toBe(`x ${REDACTED_CREDENTIAL}`);
    now += 23 * 60 * 60 * 1000;
    noteFilledSecret(SECRET); // used again: kept
    now += 2 * 60 * 60 * 1000;
    expect(redactFilledSecrets(`x ${SECRET}`)).toBe(`x ${REDACTED_CREDENTIAL}`);
    expect(redactFilledSecrets("x other-secret-value-3")).toBe("x other-secret-value-3");
  });
});
