@echo off
title Al Madina POS - Install
cd /d "%~dp0.."
echo.
echo  Al Madina POS - first-time install
echo  ----------------------------------
where node >nul 2>nul
if errorlevel 1 (
  echo  Node.js is not installed.
  echo  Download the LTS version from https://nodejs.org , install it, then run this file again.
  start "" https://nodejs.org
  pause
  exit /b 1
)
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODEMAJOR=%%v
if %NODEMAJOR% LSS 20 (
  echo  Node.js 20 or newer is needed. Please install the LTS version from https://nodejs.org
  pause
  exit /b 1
)
echo  Installing (needs internet, takes a few minutes)...
call npm install --omit=dev || goto :fail
call npm --prefix client install || goto :fail
call npm run build || goto :fail
echo.
echo  Done. Now double-click "Start POS.bat".
echo  To start the POS automatically when this computer turns on, double-click "3 - Start automatically.bat".
pause
exit /b 0
:fail
echo.
echo  Install failed. Check the internet connection and try again.
pause
exit /b 1
