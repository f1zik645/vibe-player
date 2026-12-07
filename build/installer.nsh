; Кастомный инсталлер Wavely
!macro customInit
  ; Приветственное сообщение
  MessageBox MB_OK "Добро пожаловать в Wavely!$\n$\nМузыкальный плеер нового поколения"
!macroend

!macro customInstall
  ; Создаём ярлык на рабочем столе
  CreateShortCut "$DESKTOP\Wavely.lnk" "$INSTDIR\Wavely.exe" "" "$INSTDIR\Wavely.exe" 0
!macroend

!macro customUnInstall
  ; Удаляем ярлыки при удалении
  Delete "$DESKTOP\Wavely.lnk"
  Delete "$SMPROGRAMS\Wavely.lnk"
!macroend