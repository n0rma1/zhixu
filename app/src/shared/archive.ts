import type { WorkLine } from './types/domain'

export interface DiscoveryFile { id:string; path:string; text:string; hash:string; key:boolean; category:string; pages?:number }
export interface SpaceDraft {
  name:string
  line:WorkLine
  client:string
  scope:string
  status:string
  risks:string
  stage:string
  productId?:string
  handoffId?:string
}
export interface Suggestion {
  id:string
  /** dismissed = 人工舍弃：不再作为待确认建议复现，可在「已舍弃」中恢复。 */
  kind:'match'|'new'|'potential'|'uncertain'|'dismissed'
  confidence:'high'|'medium'|'low'
  target?:string
  draft?:SpaceDraft
  reasons:string[]
  candidates?:string[]
  /** 舍弃时的首层子目录前缀（'' 表示根目录），用于扫描时自动沿用整目录舍弃规则。 */
  dir?:string
}

export interface ArchiveSettings {
  autoMatch:boolean
  autoCreate:boolean
  autoExtract:boolean
  useAi:boolean
  pptOcr:boolean
}
export interface ArchiveRow extends Suggestion {
  path:string
  hash:string
  role:'key'|'reference'|'noise'
  issue?:string
  note?:string
  owner?:string
  references:string[]
  locked:boolean
  curated:boolean
  external?:boolean
  review?:boolean
  revision:string
}
export interface Assignment {
  id:string
  revision:string
  target?:string
  draft?:SpaceDraft
  reference?:boolean
  lock?:boolean
  alias?:string
}
export interface ArchiveReport {
  settings:ArchiveSettings
  rows:ArchiveRow[]
  history:{id:string;time:string;summary:string;canUndo:boolean}[]
  warning?:string
  message?:string
  paused?:boolean
  aliases:Record<string,string>
}
export type ArchiveAction =
  | {action:'enable'; useAi:boolean}
  | {action:'list'|'pause'|'resume'|'cancel'}
  | {action:'scan'; localOnly?:boolean}
  | {action:'apply'; rows:Assignment[]; extract:boolean}
  | {action:'undo'; id:string}
  | {action:'settings'; settings:ArchiveSettings}
  | {action:'forget'; alias:string}
  /** 批量舍弃 / 恢复（restore=true 时回到待确认归属）。 */
  | {action:'dismiss'; ids:string[]; restore?:boolean}
