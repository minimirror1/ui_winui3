; ACC installer hooks (Phase 5b; docs/remote-update.md section 10, "5b").
;
; Wired by `bundle.windows.nsis.installerHooks` in tauri.windows.conf.json. Tauri's installer.nsi
; template includes this file after its own !includes (LogicLib, utils.nsh, Win\COM.nsh) but BEFORE
; its !defines and most of its Vars. A macro body is expanded where the template inserts it, so the
; NSIS_HOOK_* macros may use ${PRODUCTNAME}, ${MAINBINARYNAME}, $AppStartMenuFolder, $UpdateMode.
; A Function body here is compiled right away and may only use the Vars declared below.
;
; The installed layout: the app ("${MAINBINARYNAME}.exe"), Tauri's sidecar copy of the launcher
; (acc-launcher.exe) and, from POSTINSTALL, the WebView2 bootstrapper. Shortcuts and the scheduled
; task start the launcher, which starts and supervises the app.

; The productName of the rc builds (1.1.x up to the rename to "... 2"), which named their shortcuts.
; The install identity keeps this string too, as installer.nsi's ACCINSTALLKEY (docs/remote-update.md
; section 10, "제품 이름 변경"); this one only names the old .lnk files to migrate or remove.
!define ACC_OLD_PRODUCTNAME "Animatronics Control Center"

; Set by NSIS_HOOK_POSTINSTALL for AccRetargetShortcuts (empty until then).
Var AccMainExe
Var AccStartMenuLnk
Var AccStartMenuRootLnk
Var AccDesktopLnk

; Points a shortcut Tauri made for the main binary at the launcher instead, keeping the app's icon
; (the launcher has none) and the rest of the .lnk (AppUserModelID, pins). A shortcut that points
; anywhere else (already at the launcher, or one the user made) is left alone, so this is safe to
; repeat on every install and update. Uses $0-$3.
!macro AccRetargetShortcut shortcut mainExe
  !insertmacro IsShortcutTarget "${shortcut}" "${mainExe}"
  Pop $0
  ${If} $0 = 1
    !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
    ${If} $0 P<> 0
      ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1)'
      ${If} $1 P<> 0
        ${IPersistFile::Load} $1 '("${shortcut}", ${STGM_READWRITE})'
        ${IShellLink::SetPath} $0 '(w "$INSTDIR\acc-launcher.exe")'
        ${IShellLink::SetIconLocation} $0 '(w "${mainExe}", i 0)'
        ${IPersistFile::Save} $1 '("${shortcut}",1)'
        ${IUnknown::Release} $1 ""
      ${EndIf}
      ${IUnknown::Release} $0 ""
    ${EndIf}
  ${EndIf}
!macroend

; The Start Menu and Desktop shortcuts, at the paths Tauri's template creates them.
Function AccRetargetShortcuts
  ${If} $AccMainExe == ""
    Return ; NSIS_HOOK_POSTINSTALL has not run: the install did not get that far.
  ${EndIf}
  !insertmacro AccRetargetShortcut "$AccStartMenuLnk" "$AccMainExe"
  !insertmacro AccRetargetShortcut "$AccStartMenuRootLnk" "$AccMainExe"
  !insertmacro AccRetargetShortcut "$AccDesktopLnk" "$AccMainExe"
FunctionEnd

; The interactive finish page's "create desktop shortcut" box runs after NSIS_HOOK_POSTINSTALL and
; points the new shortcut at the main binary; catch it when the installer window closes.
Function .onGUIEnd
  Call AccRetargetShortcuts
FunctionEnd

; Deletes one of our launcher shortcuts (Tauri's uninstall only removes shortcuts to the main
; binary). Uses $0-$3.
!macro AccDeleteShortcut shortcut
  !insertmacro IsShortcutTarget "${shortcut}" "$INSTDIR\acc-launcher.exe"
  Pop $0
  ${If} $0 = 1
    !insertmacro UnpinShortcut "${shortcut}"
    Delete "${shortcut}"
  ${EndIf}
!macroend

; Gives a shortcut an rc build made as "${ACC_OLD_PRODUCTNAME}.lnk" the current name: an /UPDATE
; creates no shortcuts, so the old name would stay. Only a shortcut into this install (the launcher,
; or the main binary before AccRetargetShortcut) is touched; one with that name pointing anywhere
; else (the user's, the legacy WinUI app's) is left alone. Rename keeps the .lnk's icon and
; AppUserModelID; when the new name already exists the old one is a duplicate and is removed.
; Uses $0-$4.
!macro AccMigrateShortcut old new
  !insertmacro IsShortcutTarget "${old}" "$INSTDIR\acc-launcher.exe"
  Pop $4
  ${If} $4 <> 1
    !insertmacro IsShortcutTarget "${old}" "$INSTDIR\${MAINBINARYNAME}.exe"
    Pop $4
  ${EndIf}
  ${If} $4 = 1
    ${If} ${FileExists} "${new}"
      !insertmacro UnpinShortcut "${old}"
      Delete "${old}"
    ${Else}
      Rename "${old}" "${new}"
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  ; A running launcher cannot be overwritten but can be renamed. It is not stopped: it may be the
  ; launcher that started this installer and waits for it (Tauri's CheckIfAppIsRunning only stops
  ; processes using the main binary). After the install the launcher self-tests the new copy and
  ; restores or deletes .old (acc-launcher src/swap.rs).
  Delete "$INSTDIR\acc-launcher.exe.old"
  ${If} ${FileExists} "$INSTDIR\acc-launcher.exe"
    Rename "$INSTDIR\acc-launcher.exe" "$INSTDIR\acc-launcher.exe.old"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Next to the launcher, which runs it when WebView2 is missing (acc-launcher src/webview2.rs).
  ; Tauri's WebView2 section only extracts it to $TEMP, and skips even that on /UPDATE.
  !if "${INSTALLWEBVIEW2MODE}" == "embedBootstrapper"
    File "/oname=$INSTDIR\MicrosoftEdgeWebview2Setup.exe" "${WEBVIEW2BOOTSTRAPPERPATH}"
  !endif

  !if "${PRODUCTNAME}" != "${ACC_OLD_PRODUCTNAME}"
    !insertmacro AccMigrateShortcut "$SMPROGRAMS\${ACC_OLD_PRODUCTNAME}.lnk" "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    !insertmacro AccMigrateShortcut "$DESKTOP\${ACC_OLD_PRODUCTNAME}.lnk" "$DESKTOP\${PRODUCTNAME}.lnk"
  !endif

  StrCpy $AccMainExe "$INSTDIR\${MAINBINARYNAME}.exe"
  StrCpy $AccStartMenuLnk "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
  StrCpy $AccStartMenuRootLnk "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  StrCpy $AccDesktopLnk "$DESKTOP\${PRODUCTNAME}.lnk"
  Call AccRetargetShortcuts

  ; Per-user task (installMode currentUser: no admin); /F replaces the task an earlier install made.
  nsExec::Exec '"$SYSDIR\schtasks.exe" /Create /SC HOURLY /MO 4 /TN "ACC Update Check" /TR "\"$INSTDIR\acc-launcher.exe\" --check-only" /F'
  Pop $0
  DetailPrint "schtasks /Create ACC Update Check: $0"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Not when an installer runs this uninstaller to update in place: the launcher may be waiting on
  ; that installer, which recreates the task anyway.
  ${If} $UpdateMode <> 1
    ; Its job object takes the app down with it.
    nsExec::Exec '"$SYSDIR\taskkill.exe" /IM acc-launcher.exe /F'
    Pop $0
    ${If} $0 = 0
      Sleep 1000 ; TerminateProcess returns before the exe file is released.
    ${EndIf}
    nsExec::Exec '"$SYSDIR\schtasks.exe" /Delete /TN "ACC Update Check" /F'
    Pop $0
  ${EndIf}
  Delete "$INSTDIR\acc-launcher.exe.old"
  Delete "$INSTDIR\acc-launcher.exe.bad"
  Delete "$INSTDIR\MicrosoftEdgeWebview2Setup.exe"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    !insertmacro MUI_STARTMENU_GETFOLDER Application $AppStartMenuFolder
    !insertmacro AccDeleteShortcut "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
    ${If} $AppStartMenuFolder != ""
      RMDir "$SMPROGRAMS\$AppStartMenuFolder"
    ${EndIf}
    !insertmacro AccDeleteShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    !insertmacro AccDeleteShortcut "$DESKTOP\${PRODUCTNAME}.lnk"
    ; An rc build's shortcut that NSIS_HOOK_POSTINSTALL did not migrate (e.g. restored by the user).
    !if "${PRODUCTNAME}" != "${ACC_OLD_PRODUCTNAME}"
      !insertmacro AccDeleteShortcut "$SMPROGRAMS\${ACC_OLD_PRODUCTNAME}.lnk"
      !insertmacro AccDeleteShortcut "$DESKTOP\${ACC_OLD_PRODUCTNAME}.lnk"
    !endif
    ; "Launch at Windows startup" (acc-core src/startup.rs RUN_VALUE_NAME). Kept on /UPDATE: the
    ; same launcher path stays installed, and the user's choice must survive an update.
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "AnimatronicsControlCenter"
  ${EndIf}
!macroend
