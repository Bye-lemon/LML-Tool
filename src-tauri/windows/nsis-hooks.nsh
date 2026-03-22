!macro _AddInstallDirToUserPath
  ReadRegStr $0 HKCU "Environment" "Path"
  ${If} $0 == ""
    StrCpy $1 "$INSTDIR"
  ${Else}
    StrCpy $1 "$0;$INSTDIR"
  ${EndIf}
  WriteRegExpandStr HKCU "Environment" "Path" "$1"
  System::Call 'USER32::SendMessageTimeout(p 0xffff, i ${WM_SETTINGCHANGE}, p 0, t "Environment", i 0, i 1000, *p .r0)'
!macroend

!macro _RemoveInstallDirFromUserPath
  ReadRegStr $0 HKCU "Environment" "Path"
  ${If} $0 == ""
    Return
  ${EndIf}
  nsis_tauri_utils::StrReplace "$0" "$INSTDIR;" ""
  Pop $1
  nsis_tauri_utils::StrReplace "$1" ";$INSTDIR" ""
  Pop $2
  nsis_tauri_utils::StrReplace "$2" "$INSTDIR" ""
  Pop $3
  WriteRegExpandStr HKCU "Environment" "Path" "$3"
  System::Call 'USER32::SendMessageTimeout(p 0xffff, i ${WM_SETTINGCHANGE}, p 0, t "Environment", i 0, i 1000, *p .r0)'
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; 创建 lml-tool.exe 入口（无参数时作为 CLI 命令）
  CopyFiles /SILENT "$INSTDIR\${MAINBINARYNAME}.exe" "$INSTDIR\lml-tool.exe"
  !insertmacro _AddInstallDirToUserPath
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro _RemoveInstallDirFromUserPath
  Delete "$INSTDIR\lml-tool.exe"
!macroend

