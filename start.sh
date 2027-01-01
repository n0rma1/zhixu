#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="$ROOT_DIR/app"
CACHE_DIR="${TMPDIR:-/tmp}/zhixu-npm-cache"
ABI_MARKER="$APP_DIR/node_modules/.zhixu-electron-abi"

echo "============================================"
echo "  知序个人工作台 (Zhixu Desktop) · 一键启动"
echo "============================================"

if ! command -v node >/dev/null 2>&1; then
  echo "[错误] 未检测到 Node.js，请先安装 Node.js >= 20。"
  exit 1
fi

cd "$APP_DIR"

# 1. Install dependencies if missing
if [ ! -d "$APP_DIR/node_modules" ] || [ ! -x "$APP_DIR/node_modules/.bin/electron" ]; then
  echo "[1/3] 首次运行：正在安装依赖（使用 npmmirror 加速）..."
  ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/" \
    npm install --cache "$CACHE_DIR" --registry="https://registry.npmmirror.com"
fi

MODE="${1:-dev}"

# Optional test mode (runs Vitest under Electron's Node ABI so better-sqlite3 never needs switching)
if [ "$MODE" = "--test" ] || [ "$MODE" = "test" ]; then
  echo "[测试模式] 运行类型检查与自动化测试..."
  npm run typecheck
  ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron ./node_modules/vitest/vitest.mjs run
  exit 0
fi

# 2. Ensure better-sqlite3 matches Electron ABI (only runs once or when --rebuild is passed)
ELECTRON_VER="$(node -p "require('./node_modules/electron/package.json').version" 2>/dev/null || echo "unknown")"
NEED_REBUILD=0
if [ "$MODE" = "--rebuild" ] || [ ! -f "$ABI_MARKER" ]; then
  NEED_REBUILD=1
elif [ "$(cat "$ABI_MARKER" 2>/dev/null || true)" != "$ELECTRON_VER" ]; then
  NEED_REBUILD=1
fi

if [ "$NEED_REBUILD" -eq 1 ]; then
  echo "[2/3] 正在为 Electron v${ELECTRON_VER} 编译 better-sqlite3 原生模块..."
  npm run rebuild
  echo "$ELECTRON_VER" > "$ABI_MARKER"
else
  echo "[2/3] better-sqlite3 (Electron v${ELECTRON_VER}) 已就绪，跳过编译。"
fi

# 3. Launch or build
if [ "$MODE" = "--build" ] || [ "$MODE" = "build" ]; then
  echo "[3/3] 正在执行生产构建..."
  npm run build
  echo "构建完成：产物位于 $APP_DIR/out"
elif [ "$MODE" = "--dist" ] || [ "$MODE" = "dist" ]; then
  echo "[3/3] 正在打包 macOS 安装包 (.dmg)..."
  npm run dist:mac
else
  # Stop any stale dev Electron process from this workspace so main/preload/worker always load latest code
  pkill -f "$APP_DIR/node_modules/electron" >/dev/null 2>&1 || true
  pkill -f "$APP_DIR/node_modules/.bin/electron-vite" >/dev/null 2>&1 || true
  sleep 0.4

  # On macOS, patch dev Electron.app Info.plist & icon so Dock / Menu Bar displays "知序" instead of "Electron"
  ELECTRON_APP="$APP_DIR/node_modules/electron/dist/Electron.app"
  ELECTRON_PLIST="$ELECTRON_APP/Contents/Info.plist"
  if [ "$(uname -s)" = "Darwin" ] && [ -f "$ELECTRON_PLIST" ] && [ -x /usr/libexec/PlistBuddy ]; then
    /usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName 知序" "$ELECTRON_PLIST" >/dev/null 2>&1 || true
    /usr/libexec/PlistBuddy -c "Set :CFBundleName 知序" "$ELECTRON_PLIST" >/dev/null 2>&1 || true
    if [ -f "$APP_DIR/resources/icons/icon.icns" ]; then
      cp -f "$APP_DIR/resources/icons/icon.icns" "$ELECTRON_APP/Contents/Resources/electron.icns" >/dev/null 2>&1 || true
    fi
    touch "$ELECTRON_APP" >/dev/null 2>&1 || true
  fi

  echo "[3/3] 正在启动 知序..."
  unset ELECTRON_RUN_AS_NODE
  npm run dev
fi
