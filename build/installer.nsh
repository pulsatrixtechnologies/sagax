; Sagax's additions to electron-builder's NSIS installer (electron-builder.yml
; nsis.include). Kept small on purpose: the shortcut logic itself stays
; electron-builder's (an update passes --keep-shortcuts to the old
; uninstaller, so the .lnk files and taskbar pins are kept, never recreated).
;
; Why this exists (2026-10-19): an update moves the old install folder away
; before the new files land. While it is gone, Explorer draws every shortcut
; and taskbar pin that points at Sagax.exe with a blank icon, and it may keep
; that blank icon cached after the new Sagax.exe is back. Telling the shell
; the icons changed once the files are in makes it draw them again.
;
; Why the folder rights: Electron 43 and later abort at launch with
; STATUS_BREAKPOINT (0x80000003), no window and no log, when the install
; directory has an AppContainer package SID and no ALL APPLICATION PACKAGES
; entry. The sandbox token is then denied read access to its own files. Some
; Windows 11 images put that entry on the parent folder without (OI)(CI), so
; it never reaches a per-user install, while an inherited package SID does.
; Every install and every update re-runs this macro, so the grant repairs the
; folder each time. The sandbox stays on. The tool is the system copy: a bare
; name would let a copy planted next to the installer run first.

!macro customInstall
  ; SHCNE_UPDATEITEM (0x2000) on the executable and each shortcut,
  ; SHCNF_PATHW (0x5) | SHCNF_FLUSH (0x1000): redraw these icons now.
  System::Call 'shell32::SHChangeNotify(i 0x2000, i 0x1005, w "$appExe", p 0)'
  ${if} ${FileExists} "$newDesktopLink"
    System::Call 'shell32::SHChangeNotify(i 0x2000, i 0x1005, w "$newDesktopLink", p 0)'
  ${endIf}
  ${if} ${FileExists} "$newStartMenuLink"
    System::Call 'shell32::SHChangeNotify(i 0x2000, i 0x1005, w "$newStartMenuLink", p 0)'
  ${endIf}
  ; SHCNE_ASSOCCHANGED (0x08000000) | SHCNF_FLUSH: the shell drops its icon
  ; cache for the taskbar pins too (pinned .lnk files live in the user's
  ; roaming profile, outside the install).
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
  ; ALL APPLICATION PACKAGES and ALL RESTRICTED APPLICATION PACKAGES.
  ; (OI)(CI) so files added by a later update inherit the entry. /T repairs
  ; files already there. /C keeps going past a locked file.
  nsExec::ExecToLog '"$SYSDIR\icacls.exe" "$INSTDIR" /grant *S-1-15-2-1:(OI)(CI)(RX) /T /C'
  Pop $R0
  nsExec::ExecToLog '"$SYSDIR\icacls.exe" "$INSTDIR" /grant *S-1-15-2-2:(OI)(CI)(RX) /T /C'
  Pop $R0
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    System::Call 'kernel32::SetEnvironmentVariableW(w "ELECTRON_RUN_AS_NODE", w "1") i .r0'
    ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "$INSTDIR\resources\app.asar.unpacked\electron\agent-sessions\uninstall-cli.mjs" "$APPDATA\sagax\agent-sessions"'
    System::Call 'kernel32::SetEnvironmentVariableW(w "ELECTRON_RUN_AS_NODE", p 0) i .r0'
  ${endIf}
!macroend
; Use the volume and file index, since junctions and hard links can give
; one executable different paths.
!macro ombFileId path result missing
  System::Call 'kernel32::CreateFileW(w "${path}", i 0, i 7, p 0, i 3, i 0, p 0) p.R0 ?e'
  Pop $R2
  ${If} $R0 == -1
    ; ERROR_FILE_NOT_FOUND or ERROR_PATH_NOT_FOUND
    StrCmp $R2 2 ${missing}
    StrCmp $R2 3 ${missing} omb_wait
  ${EndIf}
  System::Call 'kernel32::GetFileInformationByHandle(p R0, p R1) i.R2'
  System::Call 'kernel32::CloseHandle(p R0)'
  StrCmp $R2 0 omb_wait
  ; BY_HANDLE_FILE_INFORMATION: volume serial, file index high and low.
  System::Call '*$R1(i, i, i, i, i, i, i, i.R2, i, i, i, i.R3, i.R4)'
  StrCpy ${result} "$R2:$R3:$R4"
!macroend

!macro ombCheckDirectory directory next
  StrCmp ${directory} "" ${next}
  StrCmp $4 "${directory}\${APP_EXECUTABLE_FILENAME}" omb_wait
  !insertmacro ombFileId "${directory}\${APP_EXECUTABLE_FILENAME}" $9 ${next}
  StrCmp $8 $9 omb_wait
!macroend

; Older installations may register only an UninstallString.
!macro ombRegisteredDirectory root result
  ReadRegStr ${result} ${root} "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} ${result} == ""
    ReadRegStr ${result} ${root} "${UNINSTALL_REGISTRY_KEY}" UninstallString
    !ifdef UNINSTALL_REGISTRY_KEY_2
      ${If} ${result} == ""
        ReadRegStr ${result} ${root} "${UNINSTALL_REGISTRY_KEY_2}" UninstallString
      ${EndIf}
    !endif
    !insertmacro GetInQuotes ${result} "${result}"
    ${If} ${result} != ""
      Push ${result}
      Call GetFileParent
      Pop ${result}
    ${EndIf}
  ${EndIf}
!macroend

!macro customCheckAppRunning
  System::Store S
  omb_check:
    !ifndef BUILD_UNINSTALLER
      !insertmacro ombRegisteredDirectory SHELL_CONTEXT $R5
      StrCpy $R6 ""
      ${If} $installMode == "all"
        !insertmacro ombRegisteredDirectory HKCU $R6
      ${EndIf}
    !endif
    System::Call 'kernel32::GetTickCount() i.r6'
    ; PROCESSENTRY32W in electron-builder's 32-bit Unicode NSIS process.
    ; Reserve another 52 bytes for BY_HANDLE_FILE_INFORMATION.
    System::Alloc 608
    Pop $0
    StrCmp $0 0 omb_busy
    System::Call '*$0(i 556)'
    IntOp $R1 $0 + 556

  omb_snapshot:
    System::Call 'kernel32::CreateToolhelp32Snapshot(i 2, i 0) p.r1'
    StrCmp $1 -1 omb_free
    System::Call 'kernel32::Process32FirstW(p r1, p r0) i.r2'
    StrCmp $2 0 omb_close

  omb_process:
    System::Call '*$0(i, i, i.r3, i, i, i, i, i, i, &w260.r4)'
    StrCmp $4 "${APP_EXECUTABLE_FILENAME}" omb_match
  omb_next:
    System::Call 'kernel32::Process32NextW(p r1, p r0) i.r2 ?e'
    Pop $5
    StrCmp $2 0 0 omb_process
    ; Process32NextW returns zero for both errors and the end of the snapshot.
    StrCmp $5 18 omb_clear omb_close

  omb_match:
    ; SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION. A process may
    ; have exited between the snapshot and OpenProcess (87).
    System::Call 'kernel32::OpenProcess(i 0x00101000, i 0, i r3) p.r7 ?e'
    Pop $2
    StrCmp $7 0 0 omb_open
    StrCmp $2 87 0 omb_close
    System::Call 'kernel32::CloseHandle(p r1)'
    System::Call 'kernel32::GetTickCount() i.r5'
    IntOp $5 $5 - $6
    IntCmpU $5 30000 omb_free omb_snapshot omb_free
  omb_open:
    System::Call 'kernel32::QueryFullProcessImageNameW(p r7, i 0, w .r4, *i ${NSIS_MAX_STRLEN}) i.r2'
    StrCmp $2 0 omb_wait
    !insertmacro ombFileId "$4" $8 omb_wait
    !insertmacro ombCheckDirectory $INSTDIR omb_registered
  omb_registered:
    !ifndef BUILD_UNINSTALLER
      !insertmacro ombCheckDirectory $R5 omb_user
    omb_user:
      !insertmacro ombCheckDirectory $R6 omb_unrelated
    omb_unrelated:
    !endif
    System::Call 'kernel32::CloseHandle(p r7)'
    Goto omb_next

  omb_wait:
    System::Call 'kernel32::CloseHandle(p r1)'
    System::Call 'kernel32::GetTickCount() i.r5'
    IntOp $5 $5 - $6
    IntOp $5 30000 - $5
    IntCmp $5 0 omb_timeout omb_timeout 0
    System::Call 'kernel32::WaitForSingleObject(p r7, i r5) i.r2'
    System::Call 'kernel32::CloseHandle(p r7)'
    ; Re-enumerate after exit to cover children and a newly opened instance.
    StrCmp $2 0 omb_snapshot omb_free
  omb_timeout:
    System::Call 'kernel32::CloseHandle(p r7)'
    Goto omb_free

  omb_close:
    System::Call 'kernel32::CloseHandle(p r1)'
  omb_free:
    System::Free $0
  omb_busy:
    IfSilent omb_cancel
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" IDRETRY omb_check
  omb_cancel:
    SetErrorLevel 1
    Quit

  omb_clear:
    System::Call 'kernel32::CloseHandle(p r1)'
    System::Free $0
    System::Store L
!macroend
