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
  echo.
  echo  [启动失败] 当前系统无法运行内置 Node.js 运行时。
  echo  常见原因：当前电脑为 Windows 7 / 8 或 32 位系统。
  echo  解决方法：在 U 盘 runtime 目录放入 node-win7.exe，或在本机安装 Node 18+。
  echo.
  pause
  exit /b 1
)

echo.
echo  ================================================
echo   小张 Agent
echo  ================================================
"%NODE_BIN%" "%ROOT%\server\browser.mjs" --probe
if errorlevel 2 goto :cli_mode

echo   正在启动本地服务并打开应用窗口...
echo   用完请点击软件左下角 [安全退出并拔盘] 再拔出 U 盘。
echo.
"%NODE_BIN%" "%ROOT%\server\index.mjs" --open
if errorlevel 1 (
  echo.
  echo  [运行异常] 服务意外退出，请检查上方提示。
  pause
)
goto :eof

:cli_mode
echo   直接进入轻量终端模式（仅占约 50MB 内存，无需浏览器）...
echo.
"%NODE_BIN%" "%ROOT%\server\cli.mjs"
if errorlevel 1 pause
endlocal
