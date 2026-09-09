; Compare complete PATH entries so uninstall cannot damage another folder
; whose name merely contains the installation directory.
; ReadRegStr returns an empty string on overflow, just as it does for a missing
; value. Inspect the UTF-16 byte count first and never write after a read error.
!macro _ReadUserPathSafely
  Push $5
  Push $6
  Push $7
  Push $8
  Push $9
  System::Call 'advapi32::RegOpenKeyExW(p 0x80000001, w "Environment", i 0, i 0x0001, *p .r5) i .r6'
  ${If} $6 == 2
  ${OrIf} $6 == 3
    Goto lml_path_missing
  ${ElseIf} $6 != 0
    DetailPrint "PATH unchanged: cannot open the user environment (Windows error $6)."
    Goto lml_path_read_unsafe
  ${EndIf}
  System::Call 'advapi32::RegQueryValueExW(p r5, w "Path", p 0, *i .r7, p 0, *i .r8) i .r6'
  System::Call 'advapi32::RegCloseKey(p r5)'
  ${If} $6 == 2
    Goto lml_path_missing
  ${ElseIf} $6 != 0
    DetailPrint "PATH unchanged: cannot query the current value (Windows error $6)."
    Goto lml_path_read_unsafe
  ${EndIf}
  ${If} $7 != 1
  ${AndIf} $7 != 2
    DetailPrint "PATH unchanged: its registry type is not a string."
    Goto lml_path_read_unsafe
  ${EndIf}
  IntOp $9 ${NSIS_MAX_STRLEN} * 2
  ${If} $8 > $9
    DetailPrint "PATH unchanged: the existing value exceeds the installer's string capacity. Add or remove the CLI directory in Windows Environment Variables."
    Goto lml_path_read_unsafe
  ${EndIf}
  ClearErrors
  ReadRegStr $0 HKCU "Environment" "Path"
  ${If} ${Errors}
    DetailPrint "PATH unchanged: reading the existing value failed."
    Goto lml_path_read_unsafe
  ${EndIf}
  ; Also reject truncated, embedded-NUL or concurrently changed values.
  StrLen $9 $0
  IntOp $9 $9 + 1
  IntOp $9 $9 * 2
  ${If} $8 != $9
    DetailPrint "PATH unchanged: its stored length does not match the complete string read."
    Goto lml_path_read_unsafe
  ${EndIf}
  Goto lml_path_read_safe
  lml_path_missing:
    StrCpy $0 ""
  lml_path_read_safe:
    Pop $9
    Pop $8
    Pop $7
    Pop $6
    Pop $5
    ClearErrors
    Goto lml_path_read_done
  lml_path_read_unsafe:
    Pop $9
    Pop $8
    Pop $7
    Pop $6
    Pop $5
    SetErrors
  lml_path_read_done:
!macroend

!macro _FilterInstallDirFromUserPath
  !insertmacro _ReadUserPathSafely
  IfErrors lml_path_filter_unsafe
  StrCpy $1 ""
  StrCpy $2 ""
  StrCpy $3 0
  lml_path_loop:
    StrCpy $4 $0 1 $3
    ${If} $4 == ";"
    ${OrIf} $4 == ""
      ${If} $2 != ""
      ${AndIf} $2 != "$INSTDIR"
      ${AndIf} $2 != "$INSTDIR\"
      ${AndIf} $2 != '"$INSTDIR"'
        ${If} $1 == ""
          StrCpy $1 "$2"
        ${Else}
          StrCpy $1 "$1;$2"
        ${EndIf}
      ${EndIf}
      StrCpy $2 ""
      ${If} $4 == ""
        Goto lml_path_filter_safe
      ${EndIf}
    ${Else}
      StrCpy $2 "$2$4"
    ${EndIf}
    IntOp $3 $3 + 1
    Goto lml_path_loop
  lml_path_filter_unsafe:
    ; IfErrors consumes the flag. Restore it for the caller's write guard.
    SetErrors
    Goto lml_path_done
  lml_path_filter_safe:
    ClearErrors
  lml_path_done:
!macroend

!macro _AddInstallDirToUserPath
  !insertmacro _FilterInstallDirFromUserPath
  ${IfNot} ${Errors}
    Push $5
    Push $6
    StrLen $5 $1
    StrLen $6 $INSTDIR
    IntOp $5 $5 + $6
    ${If} $1 != ""
      IntOp $5 $5 + 1
    ${EndIf}
    ; Reserve one character for the terminator before any concatenation.
    ${If} $5 >= ${NSIS_MAX_STRLEN}
      DetailPrint "PATH unchanged: adding the CLI directory would exceed the installer's string capacity. Add it in Windows Environment Variables."
    ${Else}
      ${If} $1 == ""
        StrCpy $1 "$INSTDIR"
      ${Else}
        StrCpy $1 "$1;$INSTDIR"
      ${EndIf}
      ClearErrors
      WriteRegExpandStr HKCU "Environment" "Path" "$1"
      ${If} ${Errors}
        DetailPrint "Could not update the user PATH. Add the CLI directory in Windows Environment Variables."
      ${Else}
        System::Call 'USER32::SendMessageTimeout(p 0xffff, i ${WM_SETTINGCHANGE}, p 0, t "Environment", i 0, i 1000, *p .r0)'
      ${EndIf}
    ${EndIf}
    Pop $6
    Pop $5
  ${EndIf}
!macroend

!macro _RemoveInstallDirFromUserPath
  !insertmacro _FilterInstallDirFromUserPath
  ${IfNot} ${Errors}
    ; Do not create a missing PATH or rewrite an already identical value.
    ${If} $0 != $1
      ClearErrors
      WriteRegExpandStr HKCU "Environment" "Path" "$1"
      ${If} ${Errors}
        DetailPrint "Could not update the user PATH. Remove the CLI directory in Windows Environment Variables."
      ${Else}
        System::Call 'USER32::SendMessageTimeout(p 0xffff, i ${WM_SETTINGCHANGE}, p 0, t "Environment", i 0, i 1000, *p .r0)'
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; 创建 lml-tool.exe 入口（无参数时作为 CLI 命令）
  CopyFiles /SILENT "$INSTDIR\${MAINBINARYNAME}.exe" "$INSTDIR\lml-tool.exe"
  !insertmacro _AddInstallDirToUserPath
  WriteRegStr HKCU "Software\Classes\lml-tool" "" "URL:lml-tool"
  WriteRegStr HKCU "Software\Classes\lml-tool" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\lml-tool\DefaultIcon" "" '"$INSTDIR\${MAINBINARYNAME}.exe",0'
  WriteRegStr HKCU "Software\Classes\lml-tool\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" --open-protocol "%1"'
!macroend

; Tauri checks for a running app after PREUNINSTALL and can still abort there.
; Remove integration only after its uninstall section has passed that check.
!macro NSIS_HOOK_POSTUNINSTALL
  ReadRegStr $0 HKCU "Software\Classes\lml-tool\shell\open\command" ""
  ${If} $0 == '"$INSTDIR\${MAINBINARYNAME}.exe" --open-protocol "%1"'
  ${OrIf} $0 == '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
    DeleteRegKey HKCU "Software\Classes\lml-tool"
  ${EndIf}
  !insertmacro _RemoveInstallDirFromUserPath
  Delete "$INSTDIR\lml-tool.exe"
  ; The alias is removed after Tauri's directory cleanup; remove only an empty dir.
  RMDir "$INSTDIR"
!macroend

