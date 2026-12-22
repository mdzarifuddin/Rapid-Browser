; Lists Rapid in Windows Settings > Default apps. Current user only, removed on uninstall.
!define CAP "Software\Clients\StartMenuInternet\RapidBrowser"
!macro customInstall
  WriteRegStr HKCU "${CAP}" "" "Rapid Browser"
  WriteRegStr HKCU "${CAP}\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "${CAP}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
  WriteRegStr HKCU "${CAP}\Capabilities" "ApplicationName" "Rapid Browser"
  WriteRegStr HKCU "${CAP}\Capabilities" "ApplicationDescription" "Private, family-safe browser"
  WriteRegStr HKCU "${CAP}\Capabilities" "ApplicationIcon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "${CAP}\Capabilities\URLAssociations" "http" "RapidBrowserURL"
  WriteRegStr HKCU "${CAP}\Capabilities\URLAssociations" "https" "RapidBrowserURL"
  WriteRegStr HKCU "Software\Classes\RapidBrowserURL" "" "Rapid Browser link"
  WriteRegStr HKCU "Software\Classes\RapidBrowserURL" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\RapidBrowserURL\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\RapidBrowserURL\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKCU "Software\RegisteredApplications" "Rapid Browser" "${CAP}\Capabilities"
!macroend
!macro customUnInstall
  DeleteRegKey HKCU "${CAP}"
  DeleteRegKey HKCU "Software\Classes\RapidBrowserURL"
  DeleteRegValue HKCU "Software\RegisteredApplications" "Rapid Browser"
!macroend
