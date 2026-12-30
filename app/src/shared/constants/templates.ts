import type {
  DeliverableMode,
  TemplateField,
  TemplateFormatConfig,
  TemplateGroup,
  TemplateSection
} from '../types/domain'

export interface BuiltinTemplateDef {
  code: string
  name: string
  groupLine: TemplateGroup
  mode: DeliverableMode
  description: string
  fields: TemplateField[]
  sections: TemplateSection[]
  rulesText: string
  sampleText: string
  formatConfig: TemplateFormatConfig
  checks: string[]
}

export const BUILTIN_TEMPLATES: BuiltinTemplateDef[] = [
  {
    code: 'spec',
    name: '交付需求文档',
    groupLine: '交付实施',
    mode: 'doc',
    description: '明确客户交付范围、业务规则、例外边界与验收标准',
    fields: [
      { key: 'customer', label: '客户/业务方', type: 'text', val: '' },
      {
        key: 'baseline',
        label: '范围基线',
        type: 'select',
        options: ['合同范围基线', '蓝图确认基线', '变更补充基线'],
        val: '蓝图确认基线'
      },
      { key: 'styleRef', label: '客户版式母版', type: 'text', val: '' }
    ],
    sections: [
      { title: '项目背景与目标', guide: '说明客户现行痛点、本期交付目标与收益边界', req: true },
      { title: '调研与确认依据', guide: '列出引用的调研记录、蓝图决策与历史版本边界', req: true },
      { title: '交付功能范围', guide: '按模块列出功能编号、描述、本期是否包含及例外说明', req: true },
      { title: '核心业务规则', guide: '描述触发条件、计算逻辑、状态流转与异常分支', req: true },
      { title: '验收标准与待确认项', guide: '给出可验证的验收场景，集中列出待客户拍板事项', req: true }
    ],
    rulesText:
      '语气正式客观；需求编号使用 REQ-001 递增；禁止将规划功能写成已上线；无依据数据必须标注【待确认】。',
    sampleText: '',
    formatConfig: {
      formats: ['docx', 'pdf', 'md', 'txt'],
      toc: true,
      watermark: '',
      pdfOrient: 'portrait'
    },
    checks: [
      '所有 REQ 编号均对应验收场景',
      '文中数字与版本均标注引用出处',
      '未决问题集中列出并可转待办',
      '不包含未脱敏的跨项目实体'
    ]
  },
  {
    code: 'design',
    name: '详细设计文档',
    groupLine: '交付实施',
    mode: 'doc',
    description: '结合交付需求与代码仓库，细化业务流转、数据模型、接口契约与异常处理',
    fields: [
      { key: 'repo', label: '关联代码仓库/分支', type: 'text', val: '' },
      {
        key: 'depth',
        label: '设计深度',
        type: 'select',
        options: ['标准（流程+表结构+接口）', '精简（流程+接口）', '深度（含时序与回滚预案）'],
        val: '标准（流程+表结构+接口）'
      },
      { key: 'audience', label: '目标读者', type: 'text', val: '研发工程师、测试工程师、架构师' }
    ],
    sections: [
      { title: '设计目标与范围边界', guide: '承接上游交付需求，明确本期改动模块与不改动范围', req: true },
      { title: '代码与基线依据', guide: '引用关联代码仓库的模块路径、关键函数及行号', req: true },
      { title: '核心处理流程与状态机', guide: '分步骤描述核心业务链路、状态转换和并发幂等处理', req: true },
      { title: '数据表结构与接口契约', guide: '列出新增/修改字段、索引、API 入参出参及错误码', req: true },
      { title: '异常处理、回滚与验证方案', guide: '覆盖失败重试、数据兼容迁移、灰度验证与待确认项', req: true }
    ],
    rulesText:
      '所有表名、字段名、接口路径须与代码库现状核对；引用代码必须注明文件路径与行号；未定接口参数标【待确认】。',
    sampleText: '',
    formatConfig: {
      formats: ['docx', 'pdf', 'md', 'txt'],
      toc: true,
      watermark: '',
      pdfOrient: 'portrait'
    },
    checks: [
      '所有接口均含错误码与幂等策略',
      '表字段改动覆盖历史数据兼容说明',
      '代码引用包含具体路径和行号',
      '上游需求中待确认项已明确处理口径'
    ]
  },
  {
    code: 'prd',
    name: '产品需求文档（PRD）',
    groupLine: '产品',
    mode: 'doc',
    description: '沉淀标准产品迭代目标、功能规格、交互规则与验收口径',
    fields: [
      { key: 'release', label: '规划版本号', type: 'text', val: '' },
      { key: 'module', label: '所属产品模块', type: 'text', val: '' },
      {
        key: 'priority',
        label: '迭代优先级',
        type: 'select',
        options: ['P0 核心', 'P1 重要', 'P2 优化'],
        val: 'P0 核心'
      }
    ],
    sections: [
      { title: '需求背景与价值', guide: '说明目标用户痛点、业务目标及衡量指标', req: true },
      { title: '标准能力现状与依据', guide: '对照产品标准层知识，说明现有能力边界', req: true },
      { title: '功能清单与权限矩阵', guide: '按功能点编号，明确适用角色与数据权限', req: true },
      { title: '详细交互与业务规则', guide: '描述主流程、字段校验、边界条件和异常反馈', req: true },
      { title: '验收标准与埋点指标', guide: '给出正常/异常验收用例与上线观察指标', req: true }
    ],
    rulesText: '保持产品通用性，避免写死单个客户特例；交互规则按“触发→校验→反馈”描述。',
    sampleText: '',
    formatConfig: {
      formats: ['docx', 'pdf', 'md', 'txt'],
      toc: true,
      watermark: '',
      pdfOrient: 'portrait'
    },
    checks: ['功能清单与权限矩阵一致', '包含空状态与异常恢复说明', '无客户定制硬编码规则']
  },
  {
    code: 'proto',
    name: '产品原型设计',
    groupLine: '产品',
    mode: 'proto',
    description: '生成可交互 HTML 线框原型与页面交互规格说明',
    fields: [
      {
        key: 'device',
        label: '目标终端',
        type: 'select',
        options: ['桌面 Web / 客户端', '移动端 H5 / 小程序', '双端适配'],
        val: '桌面 Web / 客户端'
      },
      {
        key: 'fidelity',
        label: '保真度',
        type: 'select',
        options: ['高保真可交互线框', '中保真结构原型'],
        val: '高保真可交互线框'
      },
      { key: 'pages', label: '核心页面清单', type: 'text', val: '' }
    ],
    sections: [
      { title: '核心任务与入口路径', guide: '定义目标用户、操作起点与完成标志', req: true },
      { title: '页面信息架构与组件说明', guide: '列明区域划分、筛选条件、核心指标与主次按钮', req: true },
      { title: '交互状态与异常反馈', guide: '覆盖加载态、空态、校验报错、二次确认弹窗', req: true }
    ],
    rulesText: '同步产出结构说明与可点击 HTML 线框预览；所有按钮须说明触发后的可见反馈。',
    sampleText: '',
    formatConfig: {
      formats: ['html', 'docx', 'pdf', 'md'],
      toc: false,
      watermark: '',
      pdfOrient: 'landscape'
    },
    checks: ['覆盖全部主操作与取消路径', '包含空态与校验提示', 'HTML 预览支持桌面/移动切换']
  },
  {
    code: 'split',
    name: '需求拆解清单',
    groupLine: '售前',
    mode: 'table',
    description: '将客户原始诉求或招标书逐条拆解为可评估的功能工作项',
    fields: [
      {
        key: 'granularity',
        label: '拆解粒度',
        type: 'select',
        options: ['模块 → 功能点（标准）', '模块 → 子功能 → 接口（精细）'],
        val: '模块 → 功能点（标准）'
      },
      { key: 'product', label: '对标产品线', type: 'text', val: '' }
    ],
    sections: [
      { title: '编号', guide: '如 S01', req: true },
      { title: '业务模块', guide: '所属领域', req: true },
      { title: '客户原始诉求', guide: '保留原意', req: true },
      { title: '拆解功能项', guide: '可交付颗粒度', req: true },
      { title: '优先级', guide: '高/中/低', req: true },
      { title: '待澄清问题', guide: '售前需确认点', req: true }
    ],
    rulesText: '严禁遗漏客户原文要求；每条功能项须可独立评估工作量。',
    sampleText: '',
    formatConfig: {
      formats: ['xlsx', 'pdf', 'docx', 'md', 'txt'],
      excelFreeze: true,
      excelFilter: true,
      pdfOrient: 'landscape'
    },
    checks: ['客户原始诉求 100% 映射', '所有模糊需求均列出待澄清项']
  },
  {
    code: 'gap',
    name: '定制化需求分析',
    groupLine: '售前',
    mode: 'table',
    description: '对照产品标准能力层，判定标准满足度、差异点与二开取舍建议',
    fields: [
      { key: 'baseline', label: '产品标准基线', type: 'text', val: '' },
      {
        key: 'criteria',
        label: '判定口径',
        type: 'select',
        options: ['标准 / 参数配置 / 二次开发 / 全新研发', '满足 / 部分满足 / 不满足'],
        val: '标准 / 参数配置 / 二次开发 / 全新研发'
      }
    ],
    sections: [
      { title: '编号', guide: '关联拆解编号', req: true },
      { title: '需求项', guide: '功能描述', req: true },
      { title: '匹配结论', guide: '标准/配置/二开/新研', req: true },
      { title: '产品标准能力依据', guide: '引用产品层卡片', req: true },
      { title: '差异与改造方案', guide: '技术及业务取舍', req: true }
    ],
    rulesText: '每条“标准/配置”判定必须引用产品标准层知识作为依据；严禁过度承诺未发布功能。',
    sampleText: '',
    formatConfig: {
      formats: ['xlsx', 'pdf', 'docx', 'md', 'txt'],
      excelFreeze: true,
      excelFilter: true,
      pdfOrient: 'landscape'
    },
    checks: ['全部引用产品标准层依据', '二开项说明对未来版本升级的影响']
  },
  {
    code: 'estimate',
    name: '工作量评估表',
    groupLine: '售前',
    mode: 'table',
    description: '按模块与角色估算人日、单价与风险预留，支持公式实时重算与历史系数参考',
    fields: [
      {
        key: 'method',
        label: '估算方法',
        type: 'select',
        options: ['自底向上工作项分解', '类比历史经验系数'],
        val: '自底向上工作项分解'
      },
      { key: 'riskPct', label: '默认风险预留系数 (%)', type: 'number', val: '15' },
      { key: 'unitPrice', label: '基准人日单价 (元)', type: 'number', val: '2000' }
    ],
    sections: [
      { title: '工作项/模块', guide: '对应拆解/定制项', req: true },
      { title: '类型', guide: '配置/二开/集成/实施', req: true },
      { title: '产品/顾问(人日)', guide: '数值', req: true },
      { title: '研发(人日)', guide: '数值', req: true },
      { title: '测试(人日)', guide: '数值', req: true },
      { title: '单价(元/人日)', guide: '数值', req: true },
      { title: '估算假设与风险', guide: '前提条件', req: true }
    ],
    rulesText: '工时估算必须写明前提假设；最终对外报价须经人工核定，AI 仅给出参考初值。',
    sampleText: '',
    formatConfig: {
      formats: ['xlsx', 'pdf', 'docx', 'md', 'txt'],
      excelFormula: true,
      excelFreeze: true,
      pdfOrient: 'landscape'
    },
    checks: ['所有估算项均附前提假设', '已计入测试与项目管理/风险系数', '参考个人历史经验系数校核']
  },
  {
    code: 'survey',
    name: '需求调研问卷',
    groupLine: '交付实施',
    mode: 'table',
    description: '围绕客户现行流程、数据现状与期望目标生成可发给客户填写的调研表',
    fields: [
      { key: 'role', label: '访谈对象角色', type: 'text', val: '' },
      { key: 'domain', label: '涉及业务域', type: 'text', val: '' },
      {
        key: 'count',
        label: '建议题量',
        type: 'select',
        options: ['精简版（10-15题）', '标准版（20-30题）'],
        val: '精简版（10-15题）'
      }
    ],
    sections: [
      { title: '序号', guide: 'Q01', req: true },
      { title: '业务域', guide: '分类', req: true },
      { title: '访谈对象', guide: '角色', req: true },
      { title: '调研问题', guide: '清晰可回答', req: true },
      { title: '需收集的样例材料', guide: '如历史报表/单据', req: true },
      { title: '客户答复（留空填写）', guide: '待填', req: true }
    ],
    rulesText: '问题具体避免空泛；尽量附带需要客户准备的数据或单据样例说明。',
    sampleText: '',
    formatConfig: {
      formats: ['xlsx', 'docx', 'pdf', 'md', 'txt'],
      excelFreeze: true,
      pdfOrient: 'landscape'
    },
    checks: ['每个业务域均覆盖现状、痛点、数据样例', '预留客户填写列']
  },
  {
    code: 'test',
    name: '测试用例集',
    groupLine: '交付实施',
    mode: 'table',
    description: '按需求编号系统覆盖正常、边界、权限与异常恢复场景',
    fields: [
      {
        key: 'scope',
        label: '测试类型',
        type: 'select',
        options: ['功能+异常+权限全覆盖', '核心主流程冒烟', '接口与集成回归'],
        val: '功能+异常+权限全覆盖'
      }
    ],
    sections: [
      { title: '用例编号', guide: 'TC-001', req: true },
      { title: '关联需求', guide: 'REQ编号', req: true },
      { title: '场景标题', guide: '测试点', req: true },
      { title: '前置条件与步骤', guide: '可执行步骤', req: true },
      { title: '预期结果', guide: '可观测结果', req: true },
      { title: '优先级', guide: 'P0/P1/P2', req: true }
    ],
    rulesText: '每个上游 REQ 至少覆盖 1 条正常场景与 1 条异常/边界场景。',
    sampleText: '',
    formatConfig: {
      formats: ['xlsx', 'pdf', 'md', 'txt', 'docx'],
      excelFreeze: true,
      excelFilter: true,
      pdfOrient: 'landscape'
    },
    checks: ['上游需求编号覆盖率达到 100%', '包含权限校验与重复提交场景']
  },
  {
    code: 'run',
    name: '测试执行记录',
    groupLine: '产品',
    mode: 'table',
    description: '记录实际执行结果、缺陷等级与复测状态，失败项一键转待办',
    fields: [
      { key: 'round', label: '测试轮次', type: 'text', val: '' },
      { key: 'env', label: '测试环境', type: 'text', val: '' }
    ],
    sections: [
      { title: '用例编号', guide: 'TC-001', req: true },
      { title: '测试场景', guide: '摘要', req: true },
      { title: '执行结果', guide: '通过/失败/阻塞/未执行', req: true },
      { title: '缺陷说明', guide: '现象与截图索引', req: true },
      { title: '严重等级', guide: '致命/严重/一般/建议', req: true },
      { title: '复测状态', guide: '待修复/已关闭', req: true }
    ],
    rulesText: '禁止默认自动填“通过”，未执行项保持“未执行”由测试人员实测填写。',
    sampleText: '',
    formatConfig: {
      formats: ['xlsx', 'pdf', 'docx', 'md', 'txt'],
      excelFreeze: true,
      excelFilter: true,
      pdfOrient: 'landscape'
    },
    checks: ['所有失败项均已关联缺陷说明与严重等级', '无自动伪造的通过记录']
  },
  {
    code: 'manual',
    name: '操作手册',
    groupLine: '产品',
    mode: 'doc',
    description: '按终端用户角色编写清晰的操作步骤、核对要点与常见问题',
    fields: [
      { key: 'role', label: '适用用户角色', type: 'text', val: '' },
      { key: 'ver', label: '适用系统版本', type: 'text', val: '' }
    ],
    sections: [
      { title: '适用范围与前置准备', guide: '账号权限、浏览器/客户端要求及数据前置条件', req: true },
      { title: '核心功能操作指南', guide: '分步菜单路径、表单项含义、截图占位与成功结果核对', req: true },
      { title: '高频异常处理与 FAQ', guide: '常见报错原因与用户自助排查步骤', req: true }
    ],
    rulesText: '面向最终业务用户写作，避免出现数据库表名和底层技术术语。',
    sampleText: '',
    formatConfig: {
      formats: ['docx', 'pdf', 'md', 'txt'],
      toc: true,
      watermark: '',
      pdfOrient: 'portrait'
    },
    checks: ['操作路径与最新功能一致', '不含研发内部术语']
  },
  {
    code: 'blueprint',
    name: '项目蓝图方案（含 PPT）',
    groupLine: '交付实施',
    mode: 'ppt',
    description: '内嵌 ppt-master Skill：生成总体业务蓝图、架构图与实施路线，同步输出原生可编辑 PPTX 与说明文档',
    fields: [
      {
        key: 'audience',
        label: '汇报对象',
        type: 'select',
        options: ['客户高管 / 项目委员会', '业务部门与 IT 联合评审', '售前投标述标'],
        val: '客户高管 / 项目委员会'
      },
      {
        key: 'theme',
        label: 'ppt-master 视觉主题',
        type: 'select',
        options: ['商务深蓝 (Navy)', '科技靛蓝 (Indigo)', '极简咨询白 (Minimal)'],
        val: '商务深蓝 (Navy)'
      },
      { key: 'pptxMaster', label: '企业 PPT 母版配置', type: 'text', val: '' }
    ],
    sections: [
      { title: '项目背景与核心痛点', guide: '总结现行问题、数字化目标与核心 KPI 收益', req: true },
      { title: '总体业务与系统蓝图架构', guide: '绘制业务层、应用层、数据与集成层全景视图', req: true },
      { title: '核心场景与关键规则落地', guide: '拆解重点模块如何解决业务痛点，注明标准/配置边界', req: true },
      { title: '分阶段实施路线与里程碑', guide: '按阶段列明周期、关键交付物与验收里程碑', req: true },
      { title: '项目治理与风险应对', guide: '组织分工、变更控制、关键风险及缓解措施', req: true }
    ],
    rulesText:
      '调用 ppt-master Skill 按 16:9 Design Spec 生成逐页 SVG 并编译为原生 DrawingML 可编辑 .pptx；每页要点不超过 4 条并附演讲备注。',
    sampleText: '',
    formatConfig: {
      formats: ['pptx', 'pdf', 'docx', 'md', 'txt'],
      toc: true,
      watermark: '',
      pdfOrient: 'landscape'
    },
    checks: [
      '所有架构图与数据卡片均为原生可编辑对象',
      '每页附带演讲者备注（Speaker Notes）',
      '不虚构未确认收益指标'
    ]
  },
  {
    code: 'train',
    name: '培训文档（含 PPT）',
    groupLine: '产品',
    mode: 'ppt',
    description: '内嵌 ppt-master Skill：面向业务与客户团队生成原生可编辑培训 PPT、讲义、上机演练与考核题',
    fields: [
      { key: 'audience', label: '培训对象', type: 'text', val: '' },
      { key: 'duration', label: '课程时长', type: 'text', val: '' },
      {
        key: 'theme',
        label: 'ppt-master 视觉主题',
        type: 'select',
        options: ['科技靛蓝 (Indigo)', '商务深蓝 (Navy)', '极简咨询白 (Minimal)'],
        val: '科技靛蓝 (Indigo)'
      }
    ],
    sections: [
      { title: '培训目标与课程议程', guide: '明确学完后能独立完成哪些操作，给出时间分配', req: true },
      { title: '核心概念与业务流程讲解', guide: '结合实际案例讲清系统如何配合日常业务', req: true },
      { title: '上机实操演练任务', guide: '提供标准练习数据与通关检验点', req: true },
      { title: '随堂考核与常见答疑', guide: '3-5道场景题及标准解答', req: true }
    ],
    rulesText:
      '调用 ppt-master Skill 生成 16:9 原生可编辑培训课件 PPTX，同步可导出 Word/PDF 讲义；每页要点精炼并附讲师备注。',
    sampleText: '',
    formatConfig: {
      formats: ['pptx', 'pdf', 'docx', 'md', 'txt'],
      toc: true,
      watermark: '',
      pdfOrient: 'landscape'
    },
    checks: ['包含可落地的上机演练步骤', '每页均配讲师演讲备注', '时长分配合理']
  },
  {
    code: 'plan',
    name: '项目计划',
    groupLine: '交付实施',
    mode: 'gantt',
    description: '编制里程碑、任务依赖与进度跟踪视图，联动待办并支持一键生成周报',
    fields: [
      { key: 'start', label: '计划启动日期', type: 'date', val: '' },
      { key: 'owner', label: '项目负责人', type: 'text', val: '' }
    ],
    sections: [
      { title: '项目范围与里程碑', guide: '定义关键节点与验收交付物', req: true },
      { title: '任务拆解与进度安排', guide: '阶段、起止日期、责任角色与前置依赖', req: true },
      { title: '风险与跟踪机制', guide: '高风险项预案与周报同步节奏', req: true }
    ],
    rulesText: '所有里程碑必须绑定可验收的交付物，标注关键路径风险。',
    sampleText: '',
    formatConfig: {
      formats: ['xlsx', 'pdf', 'md', 'txt'],
      pdfOrient: 'landscape'
    },
    checks: ['里程碑绑定交付物', '明确关键依赖']
  },
  {
    code: 'meeting',
    name: '会议纪要总结',
    groupLine: '通用能力',
    mode: 'doc',
    description: '提炼会议共识、争议分歧与行动项，结论可回写知识库、行动项直入待办',
    fields: [
      { key: 'mdate', label: '会议时间', type: 'date', val: '' },
      { key: 'attendees', label: '参会角色', type: 'text', val: '' }
    ],
    sections: [
      { title: '会议概览与议题', guide: '时间、参会角色与核心议题', req: true },
      { title: '已达成结论（可入库）', guide: '逐条列出明确共识与生效条件', req: true },
      { title: '分歧与待确认事项', guide: '记录未决争议、各方观点及截止澄清时间', req: true },
      { title: '行动项清单（可转待办）', guide: '表格列出事项、责任人、截止日期', req: true }
    ],
    rulesText: '严格区分“已达成结论”与“个人建议/待确认”；行动项必须明确责任人与日期。',
    sampleText: '',
    formatConfig: {
      formats: ['docx', 'pdf', 'md', 'txt'],
      toc: false,
      watermark: '',
      pdfOrient: 'portrait'
    },
    checks: ['结论与待确认明确分离', '行动项均含责任人与截止日期']
  },
  {
    code: 'issue',
    name: '问题排查报告',
    groupLine: '通用能力',
    mode: 'doc',
    description: '记录复现条件、历史案例比对、源码定位假设与修复回归结果',
    fields: [
      { key: 'env', label: '发生环境', type: 'text', val: '' },
      {
        key: 'severity',
        label: '影响级别',
        type: 'select',
        options: ['P0 阻断', 'P1 严重', 'P2 一般'],
        val: 'P1 严重'
      }
    ],
    sections: [
      { title: '问题现象与影响范围', guide: '报错日志、受影响功能与复现频率', req: true },
      { title: '历史案例与代码线索', guide: '列出命中的个人/产品知识卡片与源码行号', req: true },
      { title: '根因分析与定位验证', guide: '逐条记录验证假设及实测证据', req: true },
      { title: '处置方案与防复发措施', guide: '临时止血、根治修复、回归验证及入库建议', req: true }
    ],
    rulesText: '未实测验证的推测必须标为“待验证假设”，不可直接写为根因。',
    sampleText: '',
    formatConfig: {
      formats: ['docx', 'pdf', 'md', 'txt'],
      toc: false,
      watermark: '',
      pdfOrient: 'portrait'
    },
    checks: ['附最小复现路径', '根因有日志或源码证据支撑']
  }
]
