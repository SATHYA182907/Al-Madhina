@echo off
title Al Madina POS - Update
cd /d "%~dp0.."
echo  Close the "Al Madina POS" window before updating.
pause
where git >nul 2>nul && if exist ".git" (call git pull || goto :fail)
call npm install --omit=dev || goto :fail
call npm --prefix client install || goto :fail
call npm run build || goto :fail
echo  Updated. Start the POS again with "Start POS.bat".
pause
exit /b 0
:fail
echo  Update failed. The previous version is still installed.
pause
exit /b 1
