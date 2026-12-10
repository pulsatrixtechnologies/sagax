// #6173: property tests for the small pure module that reads a person- or
// provider-stated tool name (`shared/mcp-tool-name.ts`, `shared/tool-name.ts`).
// Each property states an invariant the function must keep on generated
// inputs, checked against a simpler reference written in the test.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { bareMcpToolName } from "./mcp-tool-name.ts";
import { nameIsCommand, SHELL_TOOL, toolIdentity } from "./tool-name.ts";

// A server's own name: letters, digits and `_`, sometimes with a `__`
// inside, sometimes ending in `_` (`claude_ai_Gmail`, `a__b`, `acme_`).
const serverName = fc
  .stringMatching(/^[a-z0-9_]{1,12}$/)
  .filter((server) => server.length > 0);

// A tool's own name: never contains `__`, so the LAST `__` in a built name
// is always the one that closes the server part.
const toolName = fc.stringMatching(/^[a-z][a-z0-9_]{0,15}$/).filter((tool) => !tool.includes("__"));

// A fully qualified `mcp__<server>__<tool>` name.
const qualifiedName = fc.tuple(serverName, toolName).map(([server, tool]) => `mcp__${server}__${tool}`);

describe("bareMcpToolName (#6173)", () => {
  // Round trip: the prefix is read up to the LAST `__`, and a tool name
  // without `__` can be the only `__` after the server, so the whole prefix
  // is what gets dropped and the tool comes back whole.
  it("returns the tool of a built mcp__server__tool name", () => {
    fc.assert(
      fc.property(fc.tuple(serverName, toolName), ([server, tool]) => {
        expect(bareMcpToolName(`mcp__${server}__${tool}`)).toBe(tool);
      }),
      { numRuns: 500 },
    );
  });

  // Agreement with a simpler reference: a name without the `mcp__` prefix
  // has nothing for the anchored prefix rule to strip, so it comes back
  // unchanged. The reference is a plain startsWith check, not the regex.
  it("leaves a name that does not start with mcp__ untouched", () => {
    fc.assert(
      fc.property(
        fc.oneof(toolName, serverName, fc.constantFrom("xmcp__a__b", "_mcp__a__b", "MCP__a__b", "mcp_x__a__b")),
        (name) => {
          expect(bareMcpToolName(name)).toBe(name.startsWith("mcp__") ? bareMcpToolName(name) : name);
        },
      ),
      { numRuns: 500 },
    );
  });

  // Idempotence: the output is a bare tool name without `__`, which can
  // never match the `mcp__<something>__` prefix again, so a second pass
  // is the identity.
  it("is idempotent on qualified and bare names alike", () => {
    fc.assert(
      fc.property(fc.oneof(qualifiedName, toolName), (name) => {
        const once = bareMcpToolName(name);
        expect(bareMcpToolName(once)).toBe(once);
      }),
      { numRuns: 500 },
    );
  });

  // Bounded output: the tool part of any input is a suffix of the input,
  // because the prefix rule only drops a leading part.
  it("never throws and never lengthens the name", () => {
    fc.assert(
      fc.property(fc.string(), (name) => {
        const bare = bareMcpToolName(name);
        expect(bare.length).toBeLessThanOrEqual(name.length);
        expect(name.endsWith(bare)).toBe(true);
      }),
      { numRuns: 500 },
    );
  });
});

describe("toolIdentity / nameIsCommand (#6173)", () => {
  // Agreement with a simpler reference: "command" is exactly the presence
  // of whitespace or a slash, checked here with a split and a char loop
  // rather than the module's own regex.
  it("nameIsCommand is true exactly when the name has a space or a slash", () => {
    const hasSpaceOrSlash = (name: string) => {
      if (name.includes(" ") || name.includes("/")) return true;
      for (const char of name) if (/\s/.test(char)) return true;
      return false;
    };
    fc.assert(
      fc.property(fc.string(), (name) => {
        expect(nameIsCommand(name)).toBe(hasSpaceOrSlash(name));
      }),
      { numRuns: 500 },
    );
  });

  // Idempotence: a command collapses to `shell`, which holds no space or
  // slash and so is itself a plain name; a plain name is returned as is.
  it("toolIdentity is idempotent", () => {
    fc.assert(
      fc.property(fc.string(), (name) => {
        const once = toolIdentity(name);
        expect(toolIdentity(once)).toBe(once);
      }),
      { numRuns: 500 },
    );
  });

  // Agreement with the reference: anything with a space or a slash maps to
  // the one shared bucket, and anything without is its own identity.
  it("maps command lines to the shell bucket and leaves plain names alone", () => {
    fc.assert(
      fc.property(fc.string(), (name) => {
        expect(toolIdentity(name)).toBe(nameIsCommand(name) ? SHELL_TOOL : name);
      }),
      { numRuns: 500 },
    );
    fc.assert(
      fc.property(
        fc
          .tuple(fc.stringMatching(/^[a-z]{1,8}$/), fc.stringMatching(/^[a-z]{1,8}$/))
          .map(([left, right]) => `${left} ${right}`),
        (commandLine) => {
          expect(toolIdentity(commandLine)).toBe(SHELL_TOOL);
        },
      ),
      { numRuns: 200 },
    );
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z][A-Za-z0-9_]{0,15}$/), (plainName) => {
        expect(toolIdentity(plainName)).toBe(plainName);
      }),
      { numRuns: 200 },
    );
  });
});