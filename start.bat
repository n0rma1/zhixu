@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion

set "ROOT_DIR=%~dp0"
set "APP_DIR=%ROOT_DIR%app"
set "ABI_MARKER=%APP_DIR%\node_modules\.zhixu-electron-abi"

echo ============================================
echo   知序个人工作台 (Zhixu Desktop) · 一键启动
echo ============================================

where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js，请先安装 Node.js 20 或以上版本。
  pause
  exit /b 1
)

cd /d "%APP_DIR%"

if not exist "%APP_DIR%\node_modules\.bin\electron.cmd" (
  echo [1/3] 首次运行：正在安装依赖（使用 npmmirror 加速）...
  set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
  call npm install --registry=https://registry.npmmirror.com
  if errorlevel 1 pause & exit /b 1
)

if not exist "%ABI_MARKER%" (
  echo [2/3] 正在为 Electron 编译 better-sqlite3 原生模块...
  call npm run rebuild
  if errorlevel 1 pause & exit /b 1
  echo ok > "%ABI_MARKER%"
) else (
  echo [2/3] better-sqlite3 已就绪，跳过编译。
)

echo [3/3] 正在启动 知序 Desktop...
call npm run dev
if errorlevel 1 pause
