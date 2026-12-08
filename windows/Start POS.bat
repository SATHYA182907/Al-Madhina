@echo off
title Al Madina POS (keep this window open)
cd /d "%~dp0.."
if not exist "client\dist\index.html" (
  echo  The POS is not installed yet. Run "1 - Install.bat" first.
  pause
  exit /b 1
)
rem Optional: put a folder path (e.g. a Google Drive folder) in backup-folder.txt to save backups there.
if exist "backup-folder.txt" set /p BACKUP_DIR=<"backup-folder.txt"
start "" cmd /c "timeout /t 3 /nobreak >nul & start http://localhost:3000"
:run
node server\index.js
if errorlevel 2 (
  pause
  exit /b 0
)
echo.
echo  The POS stopped unexpectedly. Restarting in 5 seconds... (close this window to stop it)
timeout /t 5 /nobreak >nul
goto run
