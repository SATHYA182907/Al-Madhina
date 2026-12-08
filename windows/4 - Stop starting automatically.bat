@echo off
powershell -NoProfile -Command "Remove-Item -ErrorAction SilentlyContinue ([Environment]::GetFolderPath('Startup')+'\Al Madina POS.lnk')"
echo  The POS will no longer start automatically. You can still start it with "Start POS.bat".
pause
