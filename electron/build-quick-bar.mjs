// Node-API keeps the binding in the main process under the app's own grant.
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
execFileSync("clang", [
  "-arch", "arm64", "-arch", "x86_64", "-mmacosx-version-min=12",
  "-bundle", "-undefined", "dynamic_lookup", "-fobjc-arc", "-O2",
  "-I", resolve(dirname(process.execPath), "../include/node"),
  "-framework", "AppKit", "-framework", "ApplicationServices", "-framework", "Carbon",
  resolve(here, "quick-bar-ax.m"), "-o", resolve(here, "resources/quick-bar.node"),
], { stdio: "inherit" });
