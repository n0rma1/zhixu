// Shared by document extraction, personal distillation and catalog review.
export const CLASSIFICATION_GUIDE = [
  '先通读本批，判断每条知识解决什么问题、面向什么对象，再按共同用途归纳少量大类，按业务对象与目标聚为领域，按具体动作或机制细分专题。',
  '目录格式为“大类/领域/专题”，最多三级、共80字以内。资料少时可停在前两级。大类和领域随行业与资料生成，不预设行业清单。',
  '优先复用已有目录和本批已选叫法。合并同义词、简称和不同叫法，相关但动作不同的放在同一领域下的不同专题。仅在没有合适上位类时新增，避免一文一类。',
  '例如会员续期与续费可归入同一领域，需求计划和需求预测同属需求预测，补货与调拨同属补货调拨。仅在语义相符时参考，不能把需求调研归为需求预测。',
  '可用 domainAliases 返回资料或已有目录中与本条二级领域确实同义的其他称呼（字符串数组）。不得填上下位词、相关领域或推测的别名。没有则填 []。',
  '按实际内容命名，不使用来源层、项目名、客户名、文件名、版本、单条结论或“经验”等空泛标签建目录。阶段、适用范围和结论差异单独保留。归类不改变知识内容。'
].join('\n')

export const TAXONOMY_VERSION = 2

export function normalizePath(value: string) {
  return value.split(/[／/＞>›]/).map((s) => s.trim()).filter(Boolean).join('/')
}

export function validPath(path: string) {
  return !!path && path.length <= 80 && path.split('/').length <= 3 && !/^[#]|[\r\n]/.test(path)
}

export function prefixes(path: string) {
  return path.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'))
}

// Domain names only. Never replace substrings in titles, user folders or the original text.
const aliases: Record<string, string[]> = {
  '业务知识/需求预测': ['需求预测', '需求计划', '需求规划', '需求计划与预测', '需求预测与计划'],
  '业务知识/补货调拨': ['补货调拨', '补货与调拨', '补货计划', '补货', '补库', '分货与调拨', '分货', '调拨', '调拨管理', '补货管理'],
  '业务知识/库存管理': ['库存管理', '库存策略与仿真', '库存策略'],
  '产品设计/智能应用': ['智能应用', '智能体与问答'],
  '数据与技术/接口集成': ['接口集成', '接口与集成', '系统集成'],
  '项目实施/过程管理': ['项目管理', '过程管理']
}

export function categoryKeywords(path: string) {
  const domain = path.split('/').slice(0, 2).join('/')
  return Object.prototype.hasOwnProperty.call(aliases, domain) ? aliases[domain].join(' ') : ''
}

export function suggestedPath(raw: string, known: string[] = [], synonyms: string[] = []) {
  const path = normalizePath(raw)
  if (!validPath(path) || path === '未分类') return ''
  const parts = path.split('/')
  if (known.includes(path)) return path
  const match = Object.entries(aliases).find(([, names]) => names.includes(parts[0]) || names.includes(parts[1]))
  const legacy = match?.[1].includes(parts[0])
  const field = parts[legacy ? 0 : 1]
  if (!field || (legacy && parts.length > 2)) return path

  // A unique existing domain takes precedence over a new name, including industry-specific aliases.
  const names = new Set([field, ...(match?.[1] || []), ...synonyms])
  const candidates = new Set(known.filter(p => names.has(p.split('/')[1])).map(p => p.split('/').slice(0, 2).join('/')))
  if (candidates.size > 1) return path
  const [existing] = candidates
  const domain = existing || match?.[0]
  if (!domain) return path
  let topic = parts[legacy ? 1 : 2]
  if (match?.[0] === '业务知识/补货调拨') {
    if (topic === '计算与执行') topic = '补货计算'
    if (topic === '人工调整' && /分货|^调拨/.test(field)) topic = '调拨调整'
    if (topic === '人工调整' && /^(补货|补货计划|补库|补货管理)$/.test(field)) topic = '补货调整'
  }
  const result = topic && topic !== field && topic !== domain.split('/')[1] ? domain + '/' + topic : domain
  return validPath(result) ? result : ''
}

const topics: [RegExp, string][] = [
  [/项目投入|投入概况|报价|工作量|人日估算|商务预算/, '售前与商务/投入与报价'],
  [/方案评审|决策链|商机|招标|投标|标书|竞品|售前/, '售前与商务/商机与投标'],
  [/库存仿真|库存模拟|库存策略仿真/, '业务知识/库存管理/库存仿真'],
  [/可见控件|设计系统|界面规范|交互规范|设计规范|交互设计|原型设计/, '产品设计/界面与交互'],
  [/智能体|ai问答|oneboard|智能问答|主动推荐|对话式分析/i, '产品设计/智能应用'],
  [/状态机|状态流转.*设计|操作权限|审批流程|参数清理/, '产品设计/流程与权限'],
  [/需求文档|设计文档中|变更文档|方案文档的|写作|文档规范|文档写法/, '产品设计/需求与文档'],
  [/登录|统一认证|鉴权|cookie|身份认证/i, '数据与技术/系统架构/身份认证'],
  [/分布式锁|批量计算|预计算|定时重算|计算调度/, '数据与技术/系统架构/计算与调度'],
  [/职责边界|核心架构|技术设计|技术详细设计|系统架构|项目架构/, '数据与技术/系统架构/架构设计'],
  [/上线|试运行|接口切换|切流/, '项目实施/试运行与上线'],
  [/验收|测试用例|uat|用例验证|生产环境验证|联调测试/i, '项目实施/测试与验收'],
  [/操作手册|培训/, '项目实施/培训与操作'],
  [/调研|访谈|蓝图|实施方案/, '项目实施/调研与方案'],
  [/会议|纪要|周报|沟通|汇报|里程碑|项目计划|排期/, '项目实施/过程管理/计划与沟通'],
  [/复盘|避坑|故障排查|运维/, '项目实施/运维与复盘'],
  [/详细设计|产品设计|总体设计|产品需求|需求分析/, '产品设计/需求与方案'],
  [/接口|api\b|系统集成|下发通道/i, '数据与技术/接口集成'],
  [/数据治理|数据质量|质量核验|覆盖范围|为空或恒定|字段血缘|多来源口径|统计口径/, '数据与技术/数据治理/质量与口径'],
  [/显式建模|数据建模|细粒度存储|明细先聚合/, '数据与技术/数据治理/数据建模'],
  [/调拨.*(算法输入|字段|明细表)|allocation_substitute/i, '数据与技术/数据治理/算法数据'],
  [/库存查询|库存快照|分析.库存|库存分析|库存结构/, '业务知识/库存管理/库存分析'],
  [/预测算法|算法特征|shap|特征工程/i, '业务知识/需求预测/算法与特征'],
  [/补货网络|补货线路|供应网络|网络节点角色/, '业务知识/补货调拨/网络与线路'],
  [/调拨.*(调整|清零|剔除)|调整调拨/, '业务知识/补货调拨/调拨调整'],
  [/调拨|分货|缺货分配|分配关系|多基地平衡|allocation|替代品联合求解/i, '业务知识/补货调拨/分配与平衡'],
  [/补货.*(人工|调整|采纳|免补)|补库.*免补/, '业务知识/补货调拨/补货调整'],
  [/补货.*计算|补货计算|供给口径/, '业务知识/补货调拨/补货计算'],
  [/库存策略|安全库存|库存上下限|备货/, '业务知识/库存管理/库存策略'],
  [/补货|补库|免补/, '业务知识/补货调拨/补货计算'],
  [/需求提报|需求计划|净需求|需求推演/, '业务知识/需求预测/提报与推演'],
  [/需求预测|销量预测|预测平台|预测模型|demand forecast/i, '业务知识/需求预测/预测流程'],
  [/订单|创单/, '业务知识/订单管理'],
  [/导入模板|导出|报表设计/, '产品设计/导入与导出'],
  [/主数据|基础数据|数据清单|字段|basic_city|取数|数据流程/, '数据与技术/数据治理/基础数据'],
  [/规则计算|策略类型/, '产品设计/规则配置'],
  [/测试|联调/, '项目实施/测试与验收']
]

export function localPath(title: string, content: string, file: string, known: string[]) {
  const existing = known.filter(p => {
    const leaf = p.split('/').pop()!
    return leaf.length >= 2 && title.includes(leaf) && p !== '未分类'
  }).sort((a, b) => b.split('/').pop()!.length - a.split('/').pop()!.length)
  if (existing.length && (!existing[1] || existing[0].split('/').pop() !== existing[1].split('/').pop())) {
    return existing[0]
  }
  const folders = file.split(/[\\/]/).reverse()
  const genericTitle = /^(prd|review|readme|说明|设计文档)$/i.test(title.trim())
  const context = genericTitle
    ? [...folders.filter(s => !/^(原型设计|详细设计|概要设计|评审|文档)$/.test(s)), content]
    : [title, folders[0], content, ...folders.slice(1)]
  for (const field of context) {
    const found = topics.find(([re]) => re.test(field.slice(0, 600)))
    if (found) return suggestedPath(found[1], known) || found[1]
  }
  // An established domain may fit even if none of its more specific topics applies.
  const domains = new Set(known.flatMap(p => {
    const [group, subject] = p.split('/')
    return subject?.length >= 2 && title.includes(subject) ? [group + '/' + subject] : []
  }))
  return domains.size === 1 ? [...domains][0] : '未分类'
}
