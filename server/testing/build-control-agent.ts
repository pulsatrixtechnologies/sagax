import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Build the production stream and guard from an adjacent checkout in an
// isolated module. Exclude native input drivers even on a desktop runner.
export function buildControlAgent(source: string, dir: string): string {
  for (const pkg of ["control", "inject"]) {
    const relative = join("internal", pkg);
    mkdirSync(join(dir, relative), { recursive: true });
    const files = pkg === "inject" ? ["sink.go"] : readdirSync(join(source, relative));
    for (const name of files) {
      if (name.endsWith(".go") && !name.endsWith("_test.go")) {
        copyFileSync(join(source, relative, name), join(dir, relative, name));
      }
    }
  }
  copyFileSync("server/testing/control-desktop.go", join(dir, "main.go"));
  writeFileSync(join(dir, "go.mod"), "module github.com/pulsatrixtechnologies/sagax-remote-access\n\ngo 1.23\n");
  const binary = join(dir, process.platform === "win32" ? "agent.exe" : "agent");
  execFileSync("go", ["build", "-o", binary, "."], {
    cwd: dir, windowsHide: true, timeout: 120_000,
    env: { ...process.env, CGO_ENABLED: "0", GOWORK: "off", GOPROXY: "off", GOTOOLCHAIN: "local" },
  });
  return binary;
}
