@echo off
rem Adds "Start POS" to this user's Windows Startup folder, so the POS starts when the computer turns on.
set "TARGET=%~dp0Start POS.bat"
powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup')+'\Al Madina POS.lnk'); $s.TargetPath='%TARGET%'; $s.WorkingDirectory='%~dp0'; $s.WindowStyle=7; $s.Save()"
if errorlevel 1 (
  echo  Could not add the POS to Startup.
) else (
  echo  Done. The POS will now start by itself (minimised) whenever this computer is switched on.
  echo  To undo, run "4 - Stop starting automatically.bat".
)
pause
