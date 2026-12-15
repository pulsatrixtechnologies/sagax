import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { formatPairingCode, generatePairingCode, PAIRING_CODE_ALPHABET, PAIRING_CODE_LENGTH, readCompanionPairingInput, readPairingInput, serverPairingInputProblem } from "./pairing-code.ts";

describe("the pairing code reader (upstream 4760)", () => {
  it("reads a 12-character code however it was typed", () => {
    expect(readPairingInput(" abcd-efgh jklm ")).toEqual({ kind: "code", code: "ABCDEFGHJKLM" });
    // 0, O, 1 and I are not in the alphabet: such a code was mistyped
    expect(readPairingInput("ABCD-EFGH-JKL0")).toEqual({ kind: "incomplete" });
    const code = generatePairingCode();
    expect(readPairingInput(formatPairingCode(code).toLowerCase())).toEqual({ kind: "code", code });
    for (const symbol of code) expect(PAIRING_CODE_ALPHABET).toContain(symbol);
  });

  it("keeps a QR credential verbatim", () => {
    const credential = `sgx_pair_${"A0-_".repeat(10)}abc`;
    expect(readPairingInput(credential)).toEqual({ kind: "credential", credential });
  });

  it("names what else gets pasted in the box", () => {
    expect(readPairingInput("12345678")).toEqual({ kind: "email_code" });
    expect(readPairingInput("1234 5678")).toEqual({ kind: "email_code" });
    expect(readPairingInput("123456")).toEqual({ kind: "six_digits", code: "123456" });
    expect(readPairingInput("123-456")).toEqual({ kind: "six_digits", code: "123456" });
    expect(readPairingInput(`sgx_sess_${"k".repeat(43)}`)).toEqual({ kind: "script_key" });
    expect(readPairingInput(`omb_${"k".repeat(43)}`)).toEqual({ kind: "script_key" });
    expect(readPairingInput("ABCD-EFGH")).toEqual({ kind: "incomplete" });
    expect(readPairingInput("")).toEqual({ kind: "incomplete" });
  });

  it("tells a server's box what it cannot take", () => {
    expect(serverPairingInputProblem("ABCD-EFGH-JKLM")).toBeNull();
    expect(serverPairingInputProblem("123456")).toBe("six_digits");
    expect(serverPairingInputProblem("12345678")).toBe("email_code");
    expect(serverPairingInputProblem(`sgx_sess_${"k".repeat(43)}`)).toBe("script_key");
  });

  it("tells another computer's phone link box what it cannot take", () => {
    expect(readCompanionPairingInput("abcd-efgh jklm")).toEqual({ code: "ABCDEFGHJKLM" });
    expect(readCompanionPairingInput("123 456")).toEqual({ code: "123456" });
    expect(readCompanionPairingInput("12345678")).toEqual({ problem: "email_code" });
    expect(readCompanionPairingInput("sgx_sess_ABCDE")).toEqual({ problem: "script_key" });
    expect(readCompanionPairingInput(`sgx_pair_${"k".repeat(43)}`)).toEqual({ problem: "incomplete" });
  });

  it("is the alphabet and length the phone apps read a server's code with", () => {
    // the phone apps cannot import this file: their copies are pinned here
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
    const swift = read("../ios/Sources/CompanionCore/Client.swift");
    expect(swift).toContain(`serverCodeAlphabet = "${PAIRING_CODE_ALPHABET}"`);
    expect(swift).toContain(`code.count == ${PAIRING_CODE_LENGTH}, code.allSatisfy(serverCodeAlphabet.contains)`);
    // the Android package folder is walked, so its legacy name is not written here
    let dir = "../android/core/src/main/kotlin";
    while (!readdirSync(new URL(dir, import.meta.url)).includes("Connection.kt")) dir = `${dir}/${readdirSync(new URL(dir, import.meta.url))[0]}`;
    const kotlin = read(`${dir}/Connection.kt`);
    expect(kotlin).toContain(`it.length == ${PAIRING_CODE_LENGTH} && it.all { symbol -> symbol in "${PAIRING_CODE_ALPHABET}" }`);
  });
});
