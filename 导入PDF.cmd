@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PNPM_HOME=%~dp0.tooling\pnpm-home"
if "%~1"=="" (
  echo 请把一个 PDF 文件拖到本脚本图标上再运行。
  echo 例如：将 paper.pdf 拖到 导入PDF.cmd 上。
  pause
  exit /b 1
)
echo 正在导入: %~1
echo 处理完成后文件会自动写入 Obsidian Vault。
call "%~dp0.tooling\pnpm\node_modules\.bin\pnpm.cmd" dev:cli import "%~1"
pause
