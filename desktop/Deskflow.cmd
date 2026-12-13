@echo off
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" goto setup
if not exist "out\main\index.js" goto setup
start "" "node_modules\electron\dist\electron.exe" .
exit /b
:setup
echo Run npm ci and npm run build in this folder with Node.js 22.12 or newer.
pause
exit /b 1
