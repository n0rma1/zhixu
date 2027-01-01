# 知序 Zhixu

面向同时承担**产品、售前、交付实施**多角色人员的 **Local-First AI-Native 跨平台桌面工作台**（macOS / Windows）。以「本地目录智能编目与关键文档定位 → 模型工作流自动归纳（仅冲突人工决策）→ 三层知识隔离与复用 → 动态画布与工作流驱动创作 → 多格式原生交付回流」为核心闭环，资料不搬家、隐私可控、开箱即用。

## 产品设计理念（必读）

知序的一切产品设计、架构调整与功能开发均以下列六项顶层原则为准绳——**开工前必读 [`DESIGN_PHILOSOPHY.md`](./DESIGN_PHILOSOPHY.md)，并对照其中「迭代自检清单（必过 5 题）」逐题自检**：

1. **目标优先，底座不喧宾夺主**：核心目标只有三件事——快速编写项目文档、做产品迭代设计、跟踪事项与任务进度；知识库、目录采集、模板中心与系统配置都是服务于此的上下文底座与燃料。
2. **核心空间与多产品标签模型（N:M）**：产品空间沉淀产品领域基线，项目空间 = 客户交付/售前现场，可打多个产品领域标签；项目客户层之间严格强隔离、绝不跨客户串词，定制差异精准反哺产品迭代。
3. **AI-Native 双核驱动**：交互上 AI 深度织入工作流（底部悬浮多会话命令栏、意图推荐胶囊、Generative UI 动态画布、能力边界透明）；能力上凡是强语义理解与非结构化判断都真正交给大模型，规则引擎只做降噪预处理、安全红线与离线降级。
4. **可控、可纠偏、可追溯**：AI 主导初判、人握最终裁决与锁定权（纠偏即锁定、永不覆盖）；重要交付物先对齐意图与大纲再生成，引用快照不可变。
5. **聚焦的信息架构与三层分层可视化**：顶栏收敛「工作台 / 空间 / 知识与模板 + ⚙️」，空间内产出优先一站闭环；三层泳道分层脉络图 + 列表双视图，拒绝毛线球与平铺噪音。
6. **Local-First 与迭代自检清单**：资料不搬家、数据全落本机 `ZhixuWorkspace/`、云端默认流式可逆脱敏、全本地多格式原生交付；每次迭代必过 5 题自检。

## 文档导航

| 文档 | 说明 |
| --- | --- |
| [`DESIGN_PHILOSOPHY.md`](./DESIGN_PHILOSOPHY.md) | **产品设计宪法**：六大顶层设计原则 + 迭代自检清单 + 体验与成本约定（开发准绳） |
| [`AGENTS.md`](./AGENTS.md) | 开发与 Git 工作流规范：分支职责、文档与原型同步、提交规范（所有 Agent 与开发者均须遵守） |
| [`docs/PRD_V0.3.md`](./docs/PRD_V0.3.md) | 当前版本产品需求文档（V0.3 AI-Native） |
| [`docs/prototype_v3_ai_native.html`](./docs/prototype_v3_ai_native.html) | V0.3 全功能交互原型 |
| [`design/开发设计文档_V0.2.md`](./design/开发设计文档_V0.2.md) | 工程开发设计文档 |
| [`app/README.md`](./app/README.md) | 应用工程结构（多进程架构 / 三层知识隔离 / 多模型网关）与快速开始 |

## 快速开始

```bash
cd app
npm run rebuild   # 为 Electron ABI 重编译 better-sqlite3（安装依赖或切换 Electron 版本后）
npm run dev       # 启动桌面应用

# 类型检查与自动化测试
npm run typecheck
npm test

# 生产构建与打包
npm run build
npm run dist:mac  # macOS .dmg (arm64 / x64)
npm run dist:win  # Windows .exe (NSIS) / .msi
```

也可直接运行根目录 `start.command`（macOS）/ `start.sh` / `start.bat`（Windows）启动应用。
