// The iPhone and iPad share a bot link from several places, and the share
// sheet's Copy puts it on the clipboard. Each must come from ThreadLink with
// the paired server's id: a link spelled by hand leaves the server out.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const APP = join(process.cwd(), "ios/App");
const sources = readdirSync(APP, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".swift"))
  .map((file) => ({ file, code: readFileSync(join(APP, file), "utf8").replace(/^\s*\/\/.*$/gm, "") }));

describe("iPhone and iPad conversation links", () => {
  it("spells no bot or thread link by hand", () => {
    expect(sources.filter(({ code }) => /"sagax:\/\/(?:bot|thread)\//i.test(code)).map(({ file }) => file)).toEqual([]);
  });

  it("passes the server to every link it builds", () => {
    const calls = sources.flatMap(({ file, code }) => code.split("\n")
      .filter((line) => /ThreadLink\.(?:url|botUrl)\(/.test(line))
      .map((line) => ({ file, line: line.trim() })));
    expect(calls).toHaveLength(5);
    expect(calls.filter(({ line }) => !line.includes("serverId: session.connection?.serverEnvironmentId"))).toEqual([]);
  });
});
