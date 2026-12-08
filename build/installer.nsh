!include "nsDialogs.nsh"
Var DataPath
!ifndef BUILD_UNINSTALLER
Var DataInput
Var DataDialog
Var AssocDialog
Var AssocAudioBox
Var AssocVideoBox
Var AssocAudio
Var AssocVideo
!endif

!macro customPageAfterChangeDir
  Page custom DataPage DataPageLeave
  Page custom AssocPage AssocPageLeave
  ; Defined here because this macro is expanded after multiUser.nsh declares $installMode
  ; (the rest of this file is included before it). $0 = "all" for an all-users install.
  Function AssocInstallMode
    StrCpy $0 ""
    ${If} $installMode == "all"
      StrCpy $0 "all"
    ${EndIf}
  FunctionEnd
!macroend

!ifndef BUILD_UNINSTALLER
Function DataPage
  Call instFilesPre
  ReadRegStr $DataPath HKCU "Software\ASTRELIS\Data" "Path"
  ${If} $DataPath == ""
    StrCpy $DataPath "$INSTDIR\UserData"
  ${EndIf}
  nsDialogs::Create 1018
  Pop $DataDialog
  ${NSD_CreateLabel} 0 0 100% 64u "UserData 用于保存设置、音乐库、封面、音频缓存、登录记录和插件参数。可放在其他磁盘以节省系统盘空间；只有 C 盘也可正常使用。请选择可写的专用文件夹，升级会保留已有数据。"
  Pop $0
  ${NSD_CreateDirRequest} 0 72u 78% 14u "$DataPath"
  Pop $DataInput
  ${NSD_CreateBrowseButton} 80% 72u 20% 14u "浏览…"
  Pop $0
  ${NSD_OnClick} $0 BrowseData
  nsDialogs::Show
FunctionEnd
Function BrowseData
  Pop $0
  nsDialogs::SelectFolderDialog "选择空目录或已有 ASTRELIS UserData" "$DataPath"
  Pop $0
  ${If} $0 != "error"
    ${NSD_SetText} $DataInput $0
  ${EndIf}
FunctionEnd
Function DataPageLeave
  ${NSD_GetText} $DataInput $DataPath
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File /oname=data-lifecycle.ps1 "${BUILD_RESOURCES_DIR}\data-lifecycle.ps1"
  nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\data-lifecycle.ps1" -Action Prepare -Target "$DataPath"'
  Pop $0
  Pop $1
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "数据目录不可用，请选择可写的空目录或已有 ASTRELIS UserData 目录。$\r$\n$1"
    Abort
  ${EndIf}
FunctionEnd
!endif

!macro customInstall
  ${If} $DataPath == ""
    ReadRegStr $DataPath HKCU "Software\ASTRELIS\Data" "Path"
    ${If} $DataPath == ""
      StrCpy $DataPath "$INSTDIR\UserData"
    ${EndIf}
  ${EndIf}
  ; Revalidate after application extraction, for both interactive and silent installs.
  Call DataPageLeaveSilent
  IfFileExists "$DataPath\.astrelis-owner" dataReady
    SetErrorLevel 2
    Abort "用户数据目录初始化失败，请重新选择可写的空目录或已有 ASTRELIS UserData 目录。"
  dataReady:
  ClearErrors
  FileOpen $0 "$INSTDIR\astrelis-data.ini" w
  FileWriteUTF16LE /BOM $0 "[UserData]$\r$\nPath=$DataPath$\r$\n"
  FileClose $0
  ${If} ${Errors}
    SetErrorLevel 2
    Abort "无法保存用户数据目录配置。"
  ${EndIf}
  WriteRegStr HKCU "Software\ASTRELIS\Data" "Path" "$DataPath"
  nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\localize-install.ps1" -Executable "$INSTDIR\ASTRELIS.exe"'
  Pop $0
  Pop $1
  ${If} $0 != 0
    DetailPrint "Display-name update failed: $1"
  ${EndIf}
  ${If} $installMode == "all"
    ; HKCU here would be the elevated account's, not each user's: every user sets it in Settings -> Default player.
    ; A per-user install this replaces (removed with --updated) may have left this account's entries
    ; pointing at its deleted exe: drop only those.
    nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\file-associations.ps1" -Action Unregister -Kinds Audio,Video -KeepChoice -StaleOnly -Executable "$INSTDIR\ASTRELIS.exe"'
    Pop $0
    Pop $1
    DetailPrint "All-users install: file types are registered per user in ASTRELIS Settings -> Default player."
  ${Else}
    ${If} $AssocAudio == ""
      Call ReadAssocChoice
    ${EndIf}
    StrCpy $R8 "Audio"
    StrCpy $R9 $AssocAudio
    Call ApplyAssoc
    StrCpy $R8 "Video"
    StrCpy $R9 $AssocVideo
    Call ApplyAssoc
  ${EndIf}
!macroend

!ifndef BUILD_UNINSTALLER
; Default player (build/file-associations.ps1; the same script backs Settings -> Default player).
; The choice is remembered in HKCU\Software\ASTRELIS\Associations; both kinds default to on.
Function ReadAssocChoice
  ClearErrors
  ReadRegDWORD $AssocAudio HKCU "Software\ASTRELIS\Associations" "Audio"
  ${If} ${Errors}
    StrCpy $AssocAudio 1
  ${EndIf}
  ClearErrors
  ReadRegDWORD $AssocVideo HKCU "Software\ASTRELIS\Associations" "Video"
  ${If} ${Errors}
    StrCpy $AssocVideo 1
  ${EndIf}
  ClearErrors
FunctionEnd
Function AssocPage
  ; The script registers for the current user only; an all-users install skips it (see customInstall).
  Call AssocInstallMode
  ${If} $0 == "all"
    Abort
  ${EndIf}
  ${If} $AssocAudio == ""
    Call ReadAssocChoice
  ${EndIf}
  nsDialogs::Create 1018
  Pop $AssocDialog
  ${NSD_CreateLabel} 0 0 100% 24u "设为默认播放器：勾选的文件类型会登记给星律，双击即可用星律打开。"
  Pop $0
  ${NSD_CreateCheckBox} 0 30u 100% 12u "音频文件（MP3、FLAC、WAV、M4A、APE、DSF 等 17 种）"
  Pop $AssocAudioBox
  ${NSD_OnClick} $AssocAudioBox AssocToggle
  ${If} $AssocAudio == 1
    ${NSD_Check} $AssocAudioBox
  ${EndIf}
  ${NSD_CreateCheckBox} 0 46u 100% 12u "视频文件（MP4、MKV、MOV、AVI、WebM 等 31 种）"
  Pop $AssocVideoBox
  ${NSD_OnClick} $AssocVideoBox AssocToggle
  ${If} $AssocVideo == 1
    ${NSD_Check} $AssocVideoBox
  ${EndIf}
  ${NSD_CreateLabel} 0 68u 100% 56u "Windows 不允许安装程序直接改默认程序：还没选过默认程序的格式会直接用星律打开；已经选了别的播放器的格式，请在安装后打开 星律 → 设置 → 默认播放器，点「设为默认」，再在 Windows 设置里确认。以后也可以在那里随时更改或取消。"
  Pop $0
  nsDialogs::Show
FunctionEnd
; Saved on every click as well, so Back (which skips the leave function) keeps the choice.
Function AssocToggle
  Pop $0
  Call AssocPageLeave
FunctionEnd
Function AssocPageLeave
  ${NSD_GetState} $AssocAudioBox $AssocAudio
  ${NSD_GetState} $AssocVideoBox $AssocVideo
FunctionEnd
; $R8 = Audio or Video, $R9 = 1 to register, anything else to unregister. Failures do not stop the install.
Function ApplyAssoc
  ${If} $R9 == 1
    StrCpy $R7 "Register"
  ${Else}
    StrCpy $R7 "Unregister"
  ${EndIf}
  nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\file-associations.ps1" -Action $R7 -Kinds $R8 -Executable "$INSTDIR\ASTRELIS.exe" -Language $LANGUAGE'
  Pop $0
  Pop $1
  ${If} $0 != 0
    DetailPrint "File association ($R8) failed: $1"
  ${EndIf}
FunctionEnd
Function DataPageLeaveSilent
  nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\data-lifecycle.ps1" -Action Prepare -Target "$DataPath"'
  Pop $0
  Pop $1
  ${If} $0 != 0
    SetErrorLevel 2
    Abort "$1"
  ${EndIf}
FunctionEnd
!endif

!macro customUnInstall
  ReadINIStr $DataPath "$INSTDIR\astrelis-data.ini" "UserData" "Path"
  InitPluginsDir
  CopyFiles /SILENT "$INSTDIR\resources\data-lifecycle.ps1" "$PLUGINSDIR\data-lifecycle.ps1"
  CopyFiles /SILENT "$INSTDIR\resources\installed-files.json" "$PLUGINSDIR\installed-files.json"
  ; A real uninstall removes the file types (the choice is kept for a reinstall);
  ; an update leaves them, and the new version re-registers from the remembered choice.
  ${IfNot} ${isUpdated}
    CopyFiles /SILENT "$INSTDIR\resources\file-associations.ps1" "$PLUGINSDIR\file-associations.ps1"
    nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\file-associations.ps1" -Action Unregister -Kinds Audio,Video -KeepChoice'
    Pop $0
    Pop $1
  ${EndIf}
  ${IfNot} ${isUpdated}
  ${AndIfNot} ${Silent}
    MessageBox MB_YESNO|MB_DEFBUTTON2 "是否同时清除 ASTRELIS 用户数据？$\r$\n$DataPath\Profile$\r$\n包含设置、音乐库记录、封面缓存、登录记录和插件参数。不会删除外部音乐和 VST。$\r$\n选择“否”保留数据。" IDNO preserveData
    nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\data-lifecycle.ps1" -Action RemoveData -Target "$DataPath"'
    Pop $0
    Pop $1
    ${If} $0 != 0
      MessageBox MB_ICONSTOP "清理未完成，数据已保留：$\r$\n$1"
    ${Else}
      DeleteRegKey HKCU "Software\ASTRELIS\Data"
    ${EndIf}
    preserveData:
  ${EndIf}
!macroend

!macro customRemoveFiles
  SetOutPath "$TEMP"
  nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\data-lifecycle.ps1" -Action RemoveProgram -Target "$INSTDIR" -Manifest "$PLUGINSDIR\installed-files.json"'
  Pop $0
  Pop $1
  ${If} $0 != 0
    Abort "无法安全移除程序文件：$1"
  ${EndIf}
  Delete "$INSTDIR\Uninstall ASTRELIS.exe"
  ; Keep the data-location INI for reinstall and preserve all non-program files.
!macroend
