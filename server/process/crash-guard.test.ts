import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

// Exercise Node's real unhandled rejection policy outside the test runner.
function run(body: string) {
  return spawnSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", `
    import "./server/process/server-log-capture.ts";
    import { markShuttingDown } from "./server/process/http-shutdown.ts";
    const timeout = new DOMException("deadline expired", "TimeoutError");
    ${body}
    setImmediate(() => console.log("still running"));
  `], { encoding: "utf8", timeout: 5000 });
}

it("keeps serving after a burst of unhandled timeout rejections", () => {
  const result = run(`
    for (let i = 0; i < 20; i++) Promise.reject(timeout);
    for (const code of ["ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]) {
      const cause = new Error("socket", { cause: Object.assign(new Error(), { code }) });
      Promise.reject(new TypeError("fetch failed", { cause }));
    }
  `);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain("still running");
  expect(result.stderr.match(/unhandled timeout rejection/g)).toHaveLength(1);
});

it.each([
  "Promise.reject(new TypeError('timeout setting is invalid'))",
  "Promise.reject(new DOMException('stopped', 'AbortError'))",
  "setImmediate(() => { throw timeout })",
  "markShuttingDown(); Promise.reject(timeout)",
  "for (let i = 0; i < 101; i++) Promise.reject(timeout)",
])("retains fatal handling for %s", (body) => {
  expect(run(body).status).toBe(1);
});

it("reports folded warnings and expires old timeouts", () => {
  const result = run(`
    let now = 0;
    Date.now = () => now;
    for (let i = 0; i < 100; i++) Promise.reject(timeout);
    setImmediate(() => {
      now = 60_001;
      Promise.reject(timeout);
    });
  `);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stderr).toContain("(+99 suppressed)");
});
