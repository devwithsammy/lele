@echo off
rem Double-click to start Lele. First run installs and builds (needs internet once for npm).
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 22.13 or newer is required: https://nodejs.org & pause & exit /b 1)
if not exist node_modules (
  echo Installing Lele for the first time...
  call npm install || (pause & exit /b 1)
)
if not exist apps\web\out\index.html (
  echo Building Lele...
  call npm run build || (pause & exit /b 1)
)
if not exist apps\windows-server\dist\main.js call npm run build -w @lele/windows-server
call npm start
pause
