# 知序个人工作台（Zhixu Desktop · V0.2）

面向产品、售前与交付实施多角色人员的 **Local-First 跨平台桌面应用（macOS / Windows）**，严格按照 [PRD_V0.2.md](../docs/PRD_V0.2.md) 与 [开发设计文档_V0.2.md](../design/开发设计文档_V0.2.md) 工程落地。

## 核心能力已落地

- **多进程桌面架构**：Electron Main Process + Preload 强类型白名单桥接 + 独立 `UtilityProcess` 业务引擎进程（SQLite WAL / 目录监听 / 解析 / 大模型网关 / 导出零阻塞主界面）。
- **本地存储与三层知识隔离**：`better-sqlite3` + CJK 二元分词 FTS5；`个人通用层 / 产品标准层 / 项目客户层` 强隔离查询，项目知识经「自动脱敏预览 + 人工确认」后晋升个人层跨项目复用；冲突检测阻断静默覆盖。
- **多模型统一网关与流式脱敏**：默认本地 **CCR（Claude Code Router）**（网关 SSE + CLI 双模式），内置切换 **Codex CLI（强制 `--sandbox read-only`）**，支持 OpenAI / Anthropic / Gemini / 本地 Ollama；云端发送前可逆脱敏 + 滑动窗口流式还原；API Key 经 `electron.safeStorage`（macOS Keychain / Windows DPAPI）加密存储。
- **本地目录批量扫描与增量监听**：原生目录选择 + `chokidar` 防抖监听；解析 `.docx / .xlsx / .xls / .csv / .pdf / .md / .txt` 与多语言源码；`mtime + size + SHA-256` 增量比对；原文件删除后历史交付物引用快照保持不可变。
- **工作流与五形态创作工作室**：产品/售前/交付三条工作流剧本；3 步可控向导（动态表单 → AI 追问 → 大纲锁定）→ 分章流式生成 → 确定性自动质检；支持文档章节 AI 改写、可计算工作量评估表、隔离沙箱 HTML 原型预览、**内置 `ppt-master` Skill（16:9 矢量 SVG → 原生可编辑 DrawingML `.pptx` + 演讲备注）**。
- **六要素模板中心与全本地导出**：内置 16 类模板 + 导入样例 AI 解析六要素 + 修改习惯优化；全本地零外置依赖导出 `.docx / .xlsx（含真实 Excel 公式）/ .pdf（Chromium printToPDF）/ .pptx / .html / .md / .txt` 与工作空间 `.zip` 备份。

## 快速开始

```bash
cd app

# 1. 为 Electron ABI 重新编译 better-sqlite3（安装依赖或切换 Electron 版本后）
npm run rebuild

# 2. 类型检查与自动化测试（测试使用 Electron 运行时）
npm run typecheck
npm test

# 启动桌面应用
npm run dev

# 3. 生产构建与跨平台打包
npm run build
npm run dist:mac   # 生成 macOS .dmg (arm64 / x64)
npm run dist:win   # 生成 Windows .exe (NSIS) / .msi
```
