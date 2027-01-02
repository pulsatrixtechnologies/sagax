import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

it("builds and runs the hosted UI suite for the runner architecture only", () => {
  const script = readFileSync("scripts/verify/release/verify-ios-thread-navigation-ci.sh", "utf8");
  const common = script.slice(script.indexOf("common=("), script.indexOf("xcodebuild"));
  const flags = execFileSync("bash", ["-c", `RUNNER_TEMP=.\n${common}\nprintf '%s\\n' "\${common[@]}"`], { encoding: "utf8" });
  expect(flags.split("\n")).toEqual(expect.arrayContaining([
    "ARCHS=" + execFileSync("uname", ["-m"], { encoding: "utf8" }).trim(), "ONLY_ACTIVE_ARCH=YES",
  ]));
  expect(script.match(/xcodebuild "\$\{common\[@\]\}"/g)).toHaveLength(2);
});
