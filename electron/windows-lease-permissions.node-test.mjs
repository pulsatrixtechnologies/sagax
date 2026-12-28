import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { acquireDataDirLease } from "./data-dir-lease.mjs";
import { setWindowsLeaseLanguageProvider, windowsLeaseReadMessage, withWindowsLeaseAclRepair } from "./windows-lease-permissions.mjs";

test("a denied read names the entry and gives the elevated command, in French and English", () => {
  for (const [locale, expected] of [["en", "opened as administrator"], ["fr-CA", "en tant qu’administrateur"]]) {
    const message = windowsLeaseReadMessage("fixture.lease", "C:\\data", locale);
    assert.ok(message.includes("fixture.lease") && message.includes(expected));
    assert.ok(message.includes('icacls "C:\\\\data\\\\*" /reset /T /C /Q'));
    if (locale.startsWith("fr")) {
      assert.ok(/\bton dossier\b/.test(message) && /\blance\b/.test(message) && /\brouvre\b/.test(message));
      assert.ok(!/\b(votre|vos|exécutez|rouvrez)\b/i.test(message));
    }
  }
});

test("the denied-read message follows the app language, then the system locale", () => {
  try {
    setWindowsLeaseLanguageProvider(() => "fr");
    assert.ok(windowsLeaseReadMessage("a.lease", "C:\\data").includes("ton dossier"));
    setWindowsLeaseLanguageProvider(() => "en");
    assert.ok(windowsLeaseReadMessage("a.lease", "C:\\data").includes("your data folder"));
    setWindowsLeaseLanguageProvider(() => { throw new Error("unreadable"); });
    assert.ok(windowsLeaseReadMessage("a.lease", "C:\\data").includes("data folder"));
  } finally {
    setWindowsLeaseLanguageProvider(() => process.env.SAGAX_DESKTOP_LANGUAGE);
  }
});

test("a denied lease read retries the ordinary ownership check exactly once", () => {
  const denied = Object.assign(new Error("denied"), { code: "SAGAX_LEASE_READ_DENIED" });
  const busy = new Error("live owner");
  const events = [];
  assert.throws(() => withWindowsLeaseAclRepair("fixture", () => {
    events.push("acquire");
    throw events.length === 1 ? denied : busy;
  }, (dir) => events.push(dir)), (error) => error === busy);
  assert.deepEqual(events, ["acquire", "fixture", "acquire"]);

  let attempts = 0;
  assert.throws(() => withWindowsLeaseAclRepair("fixture", () => { attempts++; throw denied; }, () => {}), (e) => e === denied);
  assert.equal(attempts, 2);
  assert.throws(() => withWindowsLeaseAclRepair("fixture", () => { throw denied; }, () => { throw Error("access denied"); }), (e) => e === denied);
  assert.throws(() => withWindowsLeaseAclRepair("fixture", () => { throw busy; }, () => assert.fail("unexpected repair")), (e) => e === busy);
});

test("Windows recovers inherited empty DACLs and still validates the original lease", { skip: process.platform !== "win32" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "sagax-inheritance-"));
  const env = { ...process.env, SAGAX_FIXTURE_DIR: dir };
  const system = join(process.env.SystemRoot, "System32");
  const ps = (script) => execFileSync(join(system, "WindowsPowerShell", "v1.0", "powershell.exe"), [
    "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from("$ErrorActionPreference = 'Stop'\n" + script, "utf16le").toString("base64"),
  ], { env, encoding: "utf8", windowsHide: true });
  const acquire = () => acquireDataDirLease(dir);
  try {
    const lease = acquire();
    const recordName = readdirSync(dir).find((name) => name.endsWith(".lease"));
    assert.ok(recordName);
    const recordPath = join(dir, recordName);
    const oldRecord = JSON.parse(readFileSync(recordPath, "utf8"));
    assert.equal(lease.release(), true);
    // The released SQLite lock would also inherit the empty DACL. Let
    // acquire recreate it under the restored policy before reading the lease.
    rmSync(`${recordPath}.lock`, { force: true });
    const sid = ps("[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value").trim();
    execFileSync(join(system, "icacls.exe"), [dir, "/grant:r", `*${sid}:(OI)(CI)F`, "*S-1-5-18:(OI)(CI)F", "*S-1-5-32-544:(OI)(CI)F"]);
    execFileSync(join(system, "icacls.exe"), [dir, "/inheritance:r"]);
    writeFileSync(recordPath, "invalid record");
    writeFileSync(join(dir, "fixture.txt"), "retained");
    const protectedFile = join(dir, "protected.txt");
    writeFileSync(protectedFile, "private");
    execFileSync(join(system, "icacls.exe"), [protectedFile, "/grant:r", `*${sid}:F`]);
    execFileSync(join(system, "icacls.exe"), [protectedFile, "/inheritance:r"]);
    const protectedDacl = () => ps("[IO.File]::GetAccessControl((Join-Path $env:SAGAX_FIXTURE_DIR 'protected.txt')).GetSecurityDescriptorSddlForm('Access')");
    const original = protectedDacl();
    env.SAGAX_FIXTURE_LEASE = recordPath;
    // Remove inheritable grants through the parent, as in #6109. Keep
    // directory access so the lease reader can still enumerate the folder.
    // Never install a replacement DACL on either child.
    ps(`
$dir = $env:SAGAX_FIXTURE_DIR
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$folderOnly = [System.Security.AccessControl.DirectorySecurity]::new()
$folderOnly.SetSecurityDescriptorSddlForm("D:P(A;;FA;;;$user)", 'Access')
[IO.Directory]::SetAccessControl($dir, $folderOnly)
`);
    // Restore only the folder policy with the legacy API. Propagating
    // these grants to the stranded children is the product's job.
    const setFolderPolicy = (adminRights) => ps(`
Add-Type -Namespace Fixture -Name Native -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("advapi32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode, SetLastError = true)]
public static extern bool SetFileSecurity(string path, uint sections, byte[] descriptor);
'@
$dir = $env:SAGAX_FIXTURE_DIR
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$sddl = "D:P(A;OICI;FA;;;$user)(A;OICI;FA;;;SY)(A;OICI;${adminRights};;;BA)"
$policy = [System.Security.AccessControl.RawSecurityDescriptor]::new($sddl)
$binary = New-Object byte[] $policy.BinaryLength
$policy.GetBinaryForm($binary, 0)
if (-not [Fixture.Native]::SetFileSecurity($dir, 4, $binary)) { throw 'folder DACL setup failed' }
foreach ($file in @($env:SAGAX_FIXTURE_LEASE, (Join-Path $dir 'fixture.txt'))) {
  $acl = [IO.File]::GetAccessControl($file, 'Access')
  $raw = [System.Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
  if ($acl.AreAccessRulesProtected -or $null -eq $raw.DiscretionaryAcl -or $raw.DiscretionaryAcl.Count -ne 0) {
    throw 'expected an empty, unprotected child DACL'
  }
}
`);
    // A root with a deliberately different policy must remain untouched.
    setFolderPolicy("FRFX");
    assert.throws(acquire, { code: "SAGAX_LEASE_READ_DENIED" });
    assert.throws(() => readFileSync(recordPath), (e) => ["EACCES", "EPERM"].includes(e.code));

    setFolderPolicy("FA");
    assert.throws(() => readFileSync(recordPath), (e) => ["EACCES", "EPERM"].includes(e.code));
    assert.throws(acquire, /lease is invalid/);
    assert.equal(readFileSync(recordPath, "utf8"), "invalid record");
    assert.equal(readFileSync(join(dir, "fixture.txt"), "utf8"), "retained");
    assert.equal(protectedDacl(), original);

    // Once an old owner is provably gone, the usual claim succeeds.
    writeFileSync(recordPath, JSON.stringify({ ...oldRecord, pid: 0x7fffffff }));
    const recovered = acquire();
    assert.equal(recovered.release(), true);
  } finally {
    // A failed assertion may leave the fixture files with empty DACLs.
    // Restore inheritance on those files so teardown cannot mask the failure.
    if (env.SAGAX_FIXTURE_LEASE) {
      for (const file of [env.SAGAX_FIXTURE_LEASE, join(dir, "fixture.txt")]) {
        if (readdirSync(dir).some((name) => join(dir, name) === file)) {
          execFileSync(join(system, "icacls.exe"), [file, "/reset"], { windowsHide: true });
        }
      }
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
