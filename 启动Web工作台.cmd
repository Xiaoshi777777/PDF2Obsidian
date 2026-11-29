@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PNPM_HOME=%~dp0.tooling\pnpm-home"
echo ============================================
echo  PDF2Obsidian Web 工作台
echo  启动后请在浏览器打开 http://localhost:3000
echo  关闭本窗口即可停止服务
echo ============================================
call "%~dp0.tooling\pnpm\node_modules\.bin\pnpm.cmd" dev:oss
pause
