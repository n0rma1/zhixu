# 知序 V0.1｜评审与验证记录

**结论**　可用于个人试用和研发方案评审。以下为多视角自查、桌面 Chrome 验证及模拟模型联调结果，未经过客户会签。上线前还需实测模型效果、接入权限、数据留存及增量同步。

## 1. 范围和基线

- 新建个人工作台。沿用旧知识库的“先看摘要、再核对出处”习惯和既有产品原型的左侧导航、白色内容区、蓝色主操作。采用新名称与山景首页，供首轮评审。工作台与旧知识库彼此独立。
- 「丰智云策」「顺丰航空」「西飞采购」「皇家小虎」仅预置下列文件的少量历史信息。文档列表、日期、任务和确认状态为交互演示。选择摘要进入草稿并不表示规则已投产。
- 验证对象为同目录的 [单文件原型](prototype.html) 和可选 [本机模型服务](pmstudio_model.py)。未批量读取、上传或改写客户原件，未运行客户业务系统。

| 项目 | 示例来源 | 可说明的范围 |
| --- | --- | --- |
| 丰智云策 | 《工业库存规划产品需求文档》V1.1 §4.3.1、《需求预测平台功能清单与操作流程》V0.2 §1.2、《SaaS 产品规划讨论》 | 安全库存配置设计、角色分工、架构讨论 |
| 顺丰航空 | 《件号清单与站点启用需求说明》V0.1 第二、三节、历史库 sf-airlines-status-20260904.md | 新诉求与曾确认上线的范围分开引用 |
| 西飞采购 | 《采购计划编制场景详细设计展开》V1.4 修订记录及第五章 | MRP、计划平衡和组批的方案分工 |
| 皇家小虎 | 《皇家小虎二期蓝图方案文档》V1.2 §2.4.2、§2.5 | 多来源分货与按来源类型下发的已评审口径 |

## 2. 问题及处理

| ID | 视角及需求 | 证据与触发 | 后果 | 严重度 | 处理及状态 | 复验 |
| --- | --- | --- | --- | --- | --- | --- |
| I01 | 用户、前端、测试 R02/R07 | 从文档创建第 5 条待办后，侧栏进入待办页出现空列表。点击元素被误当成项目参数 | 误以为任务丢失，文档、知识同样受影响 | 高 | 分离导航事件和项目参数，已修复 | 新建、勾选、按已完成筛选、打开关联文档及知识列表均通过 |
| I02 | 交互与无障碍 R01 | 初版首页两栏标题操作按钮高度不同，首行分隔线错开 | 降低扫描效率 | 低 | 对齐标题行，已修复 | 1440 宽截图检查通过。键盘焦点样式和原生弹窗已设置，未做读屏测试 |
| I03 | 产品、业务 R03/R05 | 同一标题出现新讨论稿时，仅按日期替换会丢失旧版适用条件 | 误用方案，无法还原原稿 | 高 | 同名新版本需明确保留或归档旧版。引用快照随文档保存 | 已验证未选择时阻断、旧版退出新候选、原文档保留 |
| I04 | 数据与模型 R04/R05 | 模拟模型返回缺少章节、越界编号或服务失败 | 缺项或无依据草稿可能被保存 | 高 | 校验章节标题、顺序及数字引用范围。异常时保留输入 | 以上失败均未保存，重试后保存 5 章。编号存在仍需人工判断引用内容是否支持结论 |
| I05 | 安全与权限 R02/R03 | 将个人原型复制到共享电脑或长期导入敏感资料 | 同一浏览器配置下的数据可能被读取 | 高 | 试用仅用脱敏材料。上线前需认证、项目授权、撤权处理、审计和存储策略 | 项目候选过滤与明文输入转义通过，真实权限未验证，保留为上线前置项 |
| I06 | 后端、运维、交付 R08 | 本地存储有额度限制，清理浏览器或切换访问来源无法沿用原记录 | 资料丢失或看不到原记录 | 高 | 提示本机保存范围、支持导出成果。长期存储需备份、迁移与并发控制 | 同一来源刷新保留，重置演示有效。未做容量、灾备或多窗口一致性验证 |
| I07 | 前端、测试 R06 | 新增从文档提取模板后，原有“复制修改”把点击按钮当作待提取的章节数据 | 内置模板无法复制 | 高 | 单独传递模板标识，明确区分两条入口，已修复 | 已复测复制、增移章节、套用和从文档独立提取 |

## 3. 实际验证

| 涉及入口 | 浏览器操作与观察结果 |
| --- | --- |
| R01、R02 | 首页输入并识别示例项目、切换工作分类、项目选择后刷新引用。重复项目名被拦截，新项目资料为空。全局搜索可定位已创建文档 |
| R03、R04 | 导入 Word 与文本、提炼、修改、保存待确认、确认、问答、归档。待确认及归档后无匹配，已确认时可定位原文。独立模块复核重复导入、跨项目无结果与代码样例。输入的 HTML 标签仅显示为文本 |
| R05 | 空项目或缺少主题和需求时停止。生成交付需求，编辑正文，Word、Markdown 实际下载。15 类内置模板分别生成文档，转为 Word 后由浏览器重新读取并核对输入。另检查压缩版 DOCX 导入，核对导出样本的 ZIP、XML、表格、引用目录、微软雅黑和 Arial 设置。未用桌面 Word 逐页检查排版 |
| R06 | 复制模板、改名、增加与移动章节、Markdown 模板下载、重新套用。提取文档的 5 个章节，新模板首节未带入示例客户正文。独立组件测试保留旧版和个人模板连续版本 |
| R07 | 文档转待办，保存、勾选、过滤和回看关联文档。项目空间按完成事项数展示进度。尚无甘特图或关键路径计算 |
| R08 | 离线启动、模型检测提示、浏览器刷新和重置。临时回环服务使用交付版 HTML 与 Python，模拟 Ollama 调用，验证列表筛选、三类任务、失败后重试和格式校验。未使用真实模型，模型准确率、时延与长文能力未知 |

桌面 Chrome 以 390、768、1024、1280、1440 像素宽度依次检查工作台、项目、待办、文档、模板、知识库、问答、设置、项目详情、文档详情的页面宽度和操作入口。未检测到页面横向溢出或未注册的按钮动作。查看了桌面及手机尺寸截图，手机尺寸完成示例创建。未覆盖实体手机、Safari、企业浏览器策略和辅助技术。

## 4. 试点前的决策

建议先选一个允许使用的样例项目和一版强制交付模板，把“需求说明 → 评审 → 用例 → 纪要回写”跑完。确定真实模型与数据边界后，再接目录或代码仓库。历史资料自动同步、跨项目知识脱敏复用、测试执行工具、在线协作均属于后续设计。

## 5. 素材

图标使用本机 Lucide，许可文本内嵌于 HTML。首页背景由内置 ImageGen 工具生成，完整 PNG 已作为数据内嵌于 [prototype.html](prototype.html)，无需外部资源。生成提示词如下。

> Use case: illustration-story. Asset type: an extremely wide panoramic decorative banner background for a premium personal workspace web app. Create ONLY a beautiful airy landscape illustration, no design mockup, no typography. Aspect ratio 3:1, ultra wide. Minimal contemporary Chinese mountain painting reimagined as a clean, luminous, subtly grainy editorial digital gouache illustration. Panoramic layers of distant misty periwinkle and blue alpine ridgelines, with velvety indigo blue finely detailed fir forests receding into layers of pale blue mist, an ivory apricot sun, three tiny birds in flight. At x=75%, y=38%, a very small ivory sun with a warm peach halo floats just above the peaks. Flowing ridges on the right half rise high from the right edge, their highest point around y=28%, then fade to pale blue/lavender fog towards the middle left. Concentrate all scenic detail on the right side in the middle horizontal third. On the LEFT HALF there is intentionally vast almost empty very pale cool blue-white hazy sky, an unobtrusive wisp of cloud, only faintest silhouettes of very distant mountains touching bottom. Overall tranquil morning alpine feeling, crisp flowing contours, light exquisite paper texture, dreamy atmosphere. Predominantly fresh powder blue, pale lilac, cornflower blue, lavender, periwinkle. No people, structures, foreground objects, dark tones, text, logos, UI, watermark or borders.
