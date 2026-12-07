@echo off
setlocal
set "DRIVE=%~d0"
cd /d "%TEMP%"
title 小张 Agent - 安全释放 U 盘占用
echo.
echo  ================================================
echo   正在释放 %DRIVE% 盘占用
echo  ================================================
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$drive='%DRIVE%\'; $prof=Join-Path $env:TEMP 'xiaozhang-agent-browser'; $me=Get-CimInstance Win32_Process -Filter ('ProcessId='+$PID); $skip=@($PID); if($me -and $me.ParentProcessId){$skip+=$me.ParentProcessId}; Write-Host '[1/3] 清理小张 Agent 残留进程与临时浏览器...'; $killed=0; Get-CimInstance Win32_Process | Where-Object { ($skip -notcontains $_.ProcessId) -and (($_.ExecutablePath -like ($drive+'*')) -or ($_.CommandLine -like '*xiaozhang-agent-browser*') -or ($_.Name -eq 'node.exe' -and $_.CommandLine -like ('*'+$drive+'*'))) } | ForEach-Object { Write-Host ('  - 结束进程: '+$_.Name+' (PID '+$_.ProcessId+')'); Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $killed++ }; if($killed -eq 0){Write-Host '  - 未发现小张 Agent 残留进程'}; if(Test-Path $prof){Remove-Item -LiteralPath $prof -Recurse -Force -ErrorAction SilentlyContinue}; Write-Host ('[2/3] 关闭停留在 '+$drive+' 的资源管理器窗口...'); try{$sh=New-Object -ComObject Shell.Application; foreach($w in @($sh.Windows())){try{$u=[string]$w.LocationURL; if($u -match ('file:///'+$drive.Substring(0,1)+':')){$w.Quit(); Write-Host '  - 已关闭一个资源管理器窗口'}}catch{}}}catch{}; Start-Sleep -Milliseconds 600; Write-Host ('[3/3] 复查仍有指向 '+$drive+' 的程序...'); $rest=@(Get-CimInstance Win32_Process | Where-Object { ($skip -notcontains $_.ProcessId) -and (($_.ExecutablePath -like ($drive+'*')) -or ($_.CommandLine -like ('*'+$drive+'*'))) }); if($rest.Count -gt 0){Write-Host '  [提示] 以下第三方程序仍在使用该 U 盘，请手动关闭后再弹出：'; $rest | ForEach-Object {Write-Host ('    * '+$_.Name+' (PID '+$_.ProcessId+')')}}else{Write-Host '  [完成] 占用已清理完毕！请关闭本窗口后点击右下角安全弹出 U 盘。'}"
echo.
pause
endlocal
