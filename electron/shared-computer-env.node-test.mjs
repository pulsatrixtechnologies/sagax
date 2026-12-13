import assert from "node:assert/strict";
import test from "node:test";

import { standardHostEnvironment, windowsCommandScript } from "./shared-computer-access.mjs";

test("rebuilds the Windows folders a service session strips", () => {
  const env = standardHostEnvironment({ PATH: "C:\\Windows\\System32", USERPROFILE: "C:\\Users\\Ada", SystemRoot: "C:\\Windows", SystemDrive: "C:" }, "win32");
  assert.deepEqual(env, {
    PATH: "C:\\Windows\\System32",
    USERPROFILE: "C:\\Users\\Ada",
    SystemRoot: "C:\\Windows",
    SystemDrive: "C:",
    LOCALAPPDATA: "C:\\Users\\Ada\\AppData\\Local",
    APPDATA: "C:\\Users\\Ada\\AppData\\Roaming",
    ProgramData: "C:\\ProgramData",
    ComSpec: "C:\\Windows\\System32\\cmd.exe",
  });
});

test("keeps a folder the session already provided and fills only the missing ones", () => {
  const env = standardHostEnvironment({
    USERPROFILE: "D:\\Home\\Ada", LOCALAPPDATA: "E:\\Local", SystemDrive: "C:\\", ComSpec: "D:\\Windows\\cmd.exe",
  }, "win32");
  assert.equal(env.LOCALAPPDATA, "E:\\Local");
  assert.equal(env.APPDATA, "D:\\Home\\Ada\\AppData\\Roaming");
  assert.equal(env.ProgramData, "C:\\ProgramData");
  assert.equal(env.ComSpec, "D:\\Windows\\cmd.exe");
});

test("leaves a non-Windows environment alone", () => {
  const env = standardHostEnvironment({ HOME: "/home/ada", PATH: "/usr/bin", APPDATA: "" }, "linux");
  assert.deepEqual(env, { HOME: "/home/ada", PATH: "/usr/bin" });
});

test("forces Windows command output to UTF-8", () => {
  const script = windowsCommandScript("Write-Output 'café'");
  assert.match(script, /\[Console\]::OutputEncoding = \[Text.Encoding\]::UTF8/);
  assert.match(script, /chcp.com" 65001/);
  assert.match(script, /EncodedCommand '/);
});
