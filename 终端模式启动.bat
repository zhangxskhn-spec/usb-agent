@echo off
setlocal
set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"
set "XZ_REAL_USERPROFILE=%USERPROFILE%"
cd /d "%TEMP%"
title 小张 Agent

set "NODE_BIN="
if exist "%ROOT%\runtime\node.exe" (
  "%ROOT%\runtime\node.exe" -v >nul 2>&1 && set "NODE_BIN=%ROOT%\runtime\node.exe"
)
if not defined NODE_BIN if exist "%ROOT%\runtime\node-win7.exe" (
  "%ROOT%\runtime\node-win7.exe" -v >nul 2>&1 && set "NODE_BIN=%ROOT%\runtime\node-win7.exe"
)
if not defined NODE_BIN (
  node -v >nul 2>&1 && set "NODE_BIN=node"
)
if not defined NODE_BIN (
  echo  [启动失败] 未找到可用的 Node.js 运行时。
  pause
  exit /b 1
)
"%NODE_BIN%" "%ROOT%\server\cli.mjs"
if errorlevel 1 pause
endlocal
