// Match a directory segment only. Titles of individual documents never enter
// this check. Avoid treating a feature name or a to-do folder as an archive.
const archiveMarker = /归档|存档|封存|(?<![a-z])(?:archive[sd]?|archival)(?![a-z])/gi
const notArchived = /(?:尚未|未|待|需|不|非|取消|准备|自动|智能|批量|无需|未完成|(?:^|[^a-z])(?:not|no|non|to|pending|un))$/i
const aboutArchiving = /^(?:功能|设计|需求|流程|策略|方案|工具|接口|规则|管理|服务|规范|系统|操作|指南|说明|测试|开发|模块|清单|机制|(?:api|service|design|tool|requirements?|policy|process|feature|manager|system|test|workflow|specs?)\b)/i

export function isArchiveFolder(name: string): boolean {
  const segment = name.normalize('NFKC').trim().replace(/([a-z])([A-Z])/g, '$1 $2')
  for (const match of segment.matchAll(archiveMarker)) {
    const before = segment.slice(0, match.index).replace(/[\s\p{P}\p{S}]+$/u, '')
    const suffix = segment.slice(match.index! + match[0].length)
    const after = suffix.replace(/^[\s\p{P}\p{S}]+/u, '')
    if (notArchived.test(before) || aboutArchiving.test(after)) continue
    // A separator allows a project label after the marker. Without one, only
    // accept dates, common container names and version labels.
    if (!after || after !== suffix ||
        /^(?:\d|[一二三四五六七八九十〇零]+年|区|库|目录|文件夹|资料|材料|文档|文件|项目|版本|历史|旧版|备份|副本|v\d)/i.test(after)) {
      return true
    }
  }
  return false
}
