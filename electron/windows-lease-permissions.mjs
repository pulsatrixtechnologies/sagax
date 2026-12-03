// Repair inheritance only after a Windows lease record cannot be read (#6109).
// SetAccessControl writes the existing directory DACL through Windows, which
// propagates inheritable ACEs to existing children and respects protected ACLs.
import { execFileSync } from "node:child_process";
import { win32 } from "node:path";

const REPUBLISH_PRIVATE_DACL = `
$ErrorActionPreference = 'Stop'
$dir = Get-Item -LiteralPath $env:SAGAX_LEASE_ACL_DIRECTORY -Force
if (-not $dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) { exit 1 }
$sidType = [System.Security.Principal.SecurityIdentifier]
$sections = [System.Security.AccessControl.AccessControlSections]
$acl = [IO.Directory]::GetAccessControl($dir.FullName, ($sections::Owner -bor $sections::Access))
$allowed = @([System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'S-1-5-18', 'S-1-5-32-544')
if (-not $acl.AreAccessRulesProtected -or $acl.GetOwner($sidType).Value -notin $allowed) { exit 1 }
$binary = $acl.GetSecurityDescriptorBinaryForm()
$descriptor = [System.Security.AccessControl.RawSecurityDescriptor]::new($binary, 0)
$both = [System.Security.AccessControl.AceFlags]'ObjectInherit, ContainerInherit'
$full = [int][System.Security.AccessControl.FileSystemRights]::FullControl
$found = @{}
foreach ($ace in $descriptor.DiscretionaryAcl) {
  if ($ace.AceType -ne 'AccessAllowed' -or $ace.AceFlags -ne $both -or $ace.AccessMask -ne $full -or $ace.SecurityIdentifier.Value -notin $allowed) { exit 1 }
  $found[$ace.SecurityIdentifier.Value] = $true
}
foreach ($sid in $allowed) { if (-not $found.ContainsKey($sid)) { exit 1 } }
# Mark just the verified DACL for persistence, with the same ACEs. The owner
# and auditing information stay in place. Protected descendants opt out.
$acl.SetSecurityDescriptorBinaryForm($binary, $sections::Access)
[IO.Directory]::SetAccessControl($dir.FullName, $acl)
`;

// The desktop app registers its own language flow (recoveryLanguage in main),
// so the message follows the app's language, not the system locale alone.
// The standalone server reads the language the desktop hands it in the
// environment. Only when neither says anything does the system locale decide.
let languageProvider = () => process.env.SAGAX_DESKTOP_LANGUAGE;

export function setWindowsLeaseLanguageProvider(provider) {
  languageProvider = typeof provider === "function" ? provider : () => undefined;
}

function leaseMessageLocale() {
  try {
    const language = languageProvider();
    if (typeof language === "string" && language) return language;
  } catch {
    // The data folder or the language file cannot be read: use the system locale.
  }
  return Intl.DateTimeFormat().resolvedOptions().locale;
}

/** The same diagnostic reaches the desktop startup dialog and the standalone server. */
export function windowsLeaseReadMessage(path, dataDir, locale = leaseMessageLocale()) {
  const file = JSON.stringify(path);
  const command = `icacls ${JSON.stringify(`${dataDir}\\*`)} /reset /T /C /Q`;
  return /^fr\b/i.test(locale)
    ? `Windows refuse l’accès au fichier de bail de Sagax ${file}. Sagax n’a pas pu rétablir les autorisations privées de ton dossier de données. Dans une invite de commandes ouverte en tant qu’administrateur, lance cette commande, puis rouvre Sagax : ${command}`
    : `Windows denied access to the Sagax lease at ${file}. Sagax could not restore private access to your data folder. In a command prompt opened as administrator, run this command, then reopen Sagax: ${command}`;
}

/** Never take ownership or replace a child's ACL to get past a denied read. */
function republishPrivateDirectoryAcl(dataDir) {
  const systemRoot = process.env.SystemRoot || process.env.windir || "C:\\Windows";
  const powershell = win32.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  execFileSync(powershell, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(REPUBLISH_PRIVATE_DACL, "utf16le").toString("base64")], {
    env: { ...process.env, SAGAX_LEASE_ACL_DIRECTORY: dataDir },
    stdio: "ignore",
    windowsHide: true,
    timeout: 30_000,
  });
}

/** Retry the ordinary lease protocol once; a live owner or invalid record still blocks startup. */
export function withWindowsLeaseAclRepair(dataDir, acquire, repair = republishPrivateDirectoryAcl) {
  try {
    return acquire();
  } catch (error) {
    if (error?.code !== "SAGAX_LEASE_READ_DENIED") throw error;
    try {
      repair(dataDir);
    } catch {
      throw error;
    }
    return acquire();
  }
}
