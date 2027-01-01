; Boaty installer customisations (picked up by electron-builder from build/installer.nsh).

; By default electron-builder's uninstaller, which also runs during every update, deletes the whole
; install folder with everything in it. If someone installs Boaty into a folder that holds their own
; files, those files are lost. Remove only what Boaty itself installs, and remove the folder only
; when it ends up empty.
!macro customRemoveFiles
  SetOutPath $TEMP

  Delete "$INSTDIR\Boaty.exe"
  ; Left from before the rename (Birdy became Boaty).
  Delete "$INSTDIR\Birdy.exe"
  Delete "$INSTDIR\LICENSE.electron.txt"
  Delete "$INSTDIR\LICENSES.chromium.html"
  Delete "$INSTDIR\chrome_100_percent.pak"
  Delete "$INSTDIR\chrome_200_percent.pak"
  Delete "$INSTDIR\resources.pak"
  Delete "$INSTDIR\d3dcompiler_47.dll"
  Delete "$INSTDIR\dxcompiler.dll"
  Delete "$INSTDIR\dxil.dll"
  Delete "$INSTDIR\electron_wer.dll"
  Delete "$INSTDIR\ffmpeg.dll"
  Delete "$INSTDIR\libEGL.dll"
  Delete "$INSTDIR\libGLESv2.dll"
  Delete "$INSTDIR\vk_swiftshader.dll"
  Delete "$INSTDIR\vk_swiftshader_icd.json"
  Delete "$INSTDIR\vulkan-1.dll"
  Delete "$INSTDIR\icudtl.dat"
  Delete "$INSTDIR\snapshot_blob.bin"
  Delete "$INSTDIR\v8_context_snapshot.bin"

  Delete "$INSTDIR\locales\*.pak"
  RMDir "$INSTDIR\locales"

  Delete "$INSTDIR\resources\app.asar"
  RMDir /r "$INSTDIR\resources\app.asar.unpacked"
  Delete "$INSTDIR\resources\app-update.yml"
  Delete "$INSTDIR\resources\elevate.exe"
  RMDir "$INSTDIR\resources"

  Delete "$INSTDIR\${UNINSTALL_FILENAME}"
  ; Not /r: only removed when nothing else is in it.
  RMDir "$INSTDIR"
!macroend

; Birdy was renamed Boaty: remove the old app's shortcuts and program file when Boaty installs over it.
!macro customInstall
  Delete "$DESKTOP\Birdy.lnk"
  Delete "$SMPROGRAMS\Birdy.lnk"
  Delete "$INSTDIR\Birdy.exe"

  ; "Open with Boaty" when you right-click a 3D model. This only adds a choice: whatever program
  ; already opens these files on a double-click stays as it is.
  WriteRegStr SHELL_CONTEXT "Software\Classes\Boaty.Model" "" "3D model"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Boaty.Model\DefaultIcon" "" "$INSTDIR\Boaty.exe,0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Boaty.Model\shell\open\command" "" '"$INSTDIR\Boaty.exe" "%1"'
  !insertmacro boatyOpenWith "stl"
  !insertmacro boatyOpenWith "3mf"
  !insertmacro boatyOpenWith "obj"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro boatyOpenWith EXT
  WriteRegStr SHELL_CONTEXT "Software\Classes\SystemFileAssociations\.${EXT}\shell\Boaty" "" "Open with Boaty"
  WriteRegStr SHELL_CONTEXT "Software\Classes\SystemFileAssociations\.${EXT}\shell\Boaty" "Icon" "$INSTDIR\Boaty.exe,0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\SystemFileAssociations\.${EXT}\shell\Boaty\command" "" '"$INSTDIR\Boaty.exe" "%1"'
  WriteRegStr SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "Boaty.Model" ""
!macroend

!macro boatyOpenWithRemove EXT
  DeleteRegKey SHELL_CONTEXT "Software\Classes\SystemFileAssociations\.${EXT}\shell\Boaty"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "Boaty.Model"
!macroend

; Runs during updates too; the new version's install step puts these back.
!macro customUnInstall
  !insertmacro boatyOpenWithRemove "stl"
  !insertmacro boatyOpenWithRemove "3mf"
  !insertmacro boatyOpenWithRemove "obj"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\Boaty.Model"
!macroend
