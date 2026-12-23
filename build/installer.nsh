; the pages and words of the windows setup. electron-builder pulls this in (package.json: build.nsis.include)

!ifndef BUILD_UNINSTALLER
  Var deskBox
  Var wantDesk   ; "0" = no desktop shortcut. empty (silent install) counts as yes
!endif

!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "sample shelf ${VERSION}"
  !define MUI_WELCOMEPAGE_TEXT "sorts your samples by bpm, key and type, and drags them into your daw.$\r$\n$\r$\n- your samples stay on this pc, nothing gets uploaded$\r$\n- it only runs while its window is open$\r$\n- the first scan downloads two sound models (130 mb)"
  !insertmacro MUI_PAGE_WELCOME

  ; for the finish page, which comes later
  !define MUI_FINISHPAGE_TITLE "sample shelf is installed"
  !define MUI_FINISHPAGE_TEXT "it's in $INSTDIR$\r$\n$\r$\nto remove it later: windows settings > apps > installed apps."
  !define MUI_FINISHPAGE_RUN_TEXT "open sample shelf"
!macroend

; just for this user, always: skips the "who is this for" page and never asks for admin
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; up to 0.1.0 it went into "sample-shelf". without this the new folder would end up inside the old one
!macro customInit
  ${If} $INSTDIR == "$LOCALAPPDATA\Programs\sample-shelf"
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${APP_FILENAME}"
  ${EndIf}
!macroend

; our own folder page, not the builder's (allowToChangeInstallationDirectory): that one can't check the folder first
!macro customPageAfterChangeDir
  !include StrContains.nsh
  !insertmacro skipPageIfUpdated
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE checkDir
  !define MUI_DIRECTORYPAGE_TEXT_TOP "where the app goes. your samples stay where they are."
  !insertmacro MUI_PAGE_DIRECTORY

  ; updating and uninstalling empty the app's folder, so never install into one that already has other files in it
  ; (the default library folder is called Sample Shelf too)
  Function checkDir
    ; $INSTDIR still holds the old folder here, so read the box
    FindWindow $0 "#32770" "" $HWNDPARENT
    GetDlgItem $0 $0 1019
    ${NSD_GetText} $0 $R1
    ${StrContains} $0 "${APP_FILENAME}" $R1
    ${If} $0 == ""
      StrCpy $R1 "$R1\${APP_FILENAME}"
    ${EndIf}
    ${If} ${FileExists} "$R1\*.*"
    ${AndIfNot} ${FileExists} "$R1\${APP_EXECUTABLE_FILENAME}"
      FindFirst $R2 $R3 "$R1\*.*"
      ${DoWhile} $R3 != ""
        ${If} $R3 != "."
        ${AndIf} $R3 != ".."
          FindClose $R2
          MessageBox MB_OK|MB_ICONEXCLAMATION "$R1 already has other files in it. pick an empty or new folder."
          Abort
        ${EndIf}
        FindNext $R2 $R3
      ${Loop}
      FindClose $R2
    ${EndIf}
    ; no admin, so some folders (program files) can't be written to
    StrCpy $R4 "0"
    ${IfNot} ${FileExists} "$R1\*.*"
      StrCpy $R4 "1"
    ${EndIf}
    ClearErrors
    CreateDirectory "$R1"
    FileOpen $R2 "$R1\setup-test.tmp" w
    ${If} ${Errors}
      ${If} $R4 == "1"
        RMDir "$R1"
      ${EndIf}
      MessageBox MB_OK|MB_ICONEXCLAMATION "windows won't let setup write to $R1. pick a folder of your own."
      Abort
    ${EndIf}
    FileClose $R2
    Delete "$R1\setup-test.tmp"
    ${If} $R4 == "1"
      RMDir "$R1"
    ${EndIf}
  FunctionEnd

  Page custom shortcutsPage shortcutsLeave

  Function shortcutsPage
    ${If} ${isUpdated}
      Abort
    ${EndIf}
    ; always its own folder, never loose in one you picked
    ${StrContains} $0 "${APP_FILENAME}" $INSTDIR
    ${If} $0 == ""
      StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
    ${EndIf}
    ; an update starts from what's there now
    ${If} $wantDesk == ""
      StrCpy $wantDesk "1"
      ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      ${AndIfNot} ${FileExists} "$DESKTOP\${SHORTCUT_NAME}.lnk"
        StrCpy $wantDesk "0"
      ${EndIf}
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "Shortcuts" "how do you want to open it?"
    nsDialogs::Create 1018
    Pop $0
    ${NSD_CreateCheckbox} 0 0 100% 12u "put a shortcut on the desktop"
    Pop $deskBox
    ${If} $wantDesk == "1"
      ${NSD_Check} $deskBox
    ${EndIf}
    ${NSD_CreateLabel} 0 20u 100% 12u "it's always in the start menu too."
    Pop $0
    ${NSD_CreateLabel} 0 44u 100% 30u "installs to:$\r$\n$INSTDIR"
    Pop $0
    nsDialogs::Show
  FunctionEnd

  Function shortcutsLeave
    ${NSD_GetState} $deskBox $wantDesk
  FunctionEnd
!macroend

!macro customInstall
  ${If} $wantDesk == "0"
    Delete "$newDesktopLink"
  ${ElseIf} $wantDesk == "1"
  ${AndIfNot} ${FileExists} "$newDesktopLink"
    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
  ${EndIf}
!macroend

!macro customUnWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "remove sample shelf"
  !define MUI_WELCOMEPAGE_TEXT "this removes the app and its shortcuts.$\r$\n$\r$\nyour samples, the copies it made and your settings stay."
  !insertmacro MUI_UNPAGE_WELCOME
!macroend
