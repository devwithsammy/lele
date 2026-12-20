; Installer for Lele. Built by build.mjs, which passes VERSION, STAGE, ICON, SIDE and OUT.
; Installs for the current user only, so it needs no administrator rights.
Unicode true
SetCompressor /SOLID lzma
!include MUI2.nsh
!include x64.nsh

Name "Lele"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\Lele"
RequestExecutionLevel user
BrandingText "Lele ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey ProductName "Lele"
VIAddVersionKey FileDescription "Lele installer"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey ProductVersion "${VERSION}"
VIAddVersionKey LegalCopyright "Lele"

!define UNINST "Software\Microsoft\Windows\CurrentVersion\Uninstall\Lele"
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${SIDE}"

!define MUI_WELCOMEPAGE_TITLE "Install Lele"
!define MUI_WELCOMEPAGE_TEXT "Lele moves photos, videos and files between your iPhone and this PC over your own Wi-Fi.$\r$\n$\r$\nIf Windows Firewall asks about Lele the first time it starts, allow it on Private networks. Your phone cannot connect without that."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "Lele is installed"
!define MUI_FINISHPAGE_TEXT "Open Lele from the Start menu any time. To stop it, use Settings in the Lele dashboard."
!define MUI_FINISHPAGE_RUN "$INSTDIR\Lele.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open Lele now"
!define MUI_FINISHPAGE_SHOWREADME ""
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Create a desktop shortcut"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION DesktopShortcut
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "Lele needs 64-bit Windows 10 or 11." /SD IDOK
    Abort
  ${EndIf}
FunctionEnd

Function DesktopShortcut
  CreateShortcut "$DESKTOP\Lele.lnk" "$INSTDIR\Lele.exe"
FunctionEnd

Section
  ; Updating: a running Lele would keep its files locked.
  IfFileExists "$INSTDIR\Lele.exe" 0 +2
    ExecWait '"$INSTDIR\Lele.exe" --stop'
  RMDir /r "$INSTDIR\web"
  SetOutPath "$INSTDIR"
  File /r "${STAGE}/*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Lele.lnk" "$INSTDIR\Lele.exe"
  WriteRegStr HKCU "${UNINST}" "DisplayName" "Lele"
  WriteRegStr HKCU "${UNINST}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST}" "DisplayIcon" "$INSTDIR\Lele.exe"
  WriteRegStr HKCU "${UNINST}" "Publisher" "Lele"
  WriteRegStr HKCU "${UNINST}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINST}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINST}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNINST}" "EstimatedSize" 92000
SectionEnd

Section "Uninstall"
  ExecWait '"$INSTDIR\Lele.exe" --stop'
  ; Received files are never touched. Only names Lele itself creates are deleted.
  MessageBox MB_YESNO|MB_ICONQUESTION "Also remove Lele's settings, history and paired phones?$\r$\n$\r$\nFiles you received stay where they are." /SD IDNO IDNO keep
    Delete "$LOCALAPPDATA\Lele\lele.db"
    Delete "$LOCALAPPDATA\Lele\lele.db-wal"
    Delete "$LOCALAPPDATA\Lele\lele.db-shm"
    Delete "$LOCALAPPDATA\Lele\lele.pid"
    Delete "$LOCALAPPDATA\Lele\lele.log"
    Delete "$LOCALAPPDATA\Lele\lele-error.log"
    RMDir /r "$LOCALAPPDATA\Lele\outbox"
    RMDir "$LOCALAPPDATA\Lele"
  keep:
  Delete "$SMPROGRAMS\Lele.lnk"
  Delete "$DESKTOP\Lele.lnk"
  RMDir /r "$INSTDIR\web"
  Delete "$INSTDIR\Lele.exe"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNINST}"
SectionEnd
