import React, { useState } from 'react'
import { Archive, FileMinus, RotateCcw, X } from 'lucide-react'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import type { CatalogedFile, DocRoleUpdateResult, FileDocRole } from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'

export const DOC_ROLE_LABEL: Record<FileDocRole, string> = {
  key: '关键文档',
  reference: '非关键',
  noise: '已舍弃'
}

const roleToast = (role: FileDocRole, updated: number, archivedCards: number) => {
  if (role === 'key') return `已恢复 ${updated} 份文档为关键文档（已锁定，扫描与 AI 不再重新分级）`
  if (role === 'reference') return `已将 ${updated} 份文档设为非关键（已锁定，可在「已降级与舍弃」中找回）`
  return `已舍弃 ${updated} 份文档${archivedCards > 0 ? `，并下线 ${archivedCards} 张关联活跃知识卡片` : ''}（已锁定，可在「已降级与舍弃」中找回）`
}

export interface DocRoleMutator {
  /** Applies immediately; only a dismissal with linked active cards pauses for confirmation. */
  mutate: (targets: CatalogedFile[], docRole: FileDocRole) => void
  run: (targets: CatalogedFile[], docRole: FileDocRole, archiveCards: boolean) => Promise<DocRoleUpdateResult | null>
  confirmDocs: CatalogedFile[] | null
  cancelConfirm: () => void
  acceptConfirm: (archiveCards: boolean) => void
  busy: boolean
}

/**
 * Shared manual doc-role correction flow (demote / dismiss / restore) used by the
 * key documents panel and the document reader. One IPC call, one audit trail.
 */
export function useDocRoleMutator(onDone?: (docRole: FileDocRole, result: DocRoleUpdateResult) => void): DocRoleMutator {
  const { invoke, bootstrap, toast } = useAppStore()
  const [confirmDocs, setConfirmDocs] = useState<CatalogedFile[] | null>(null)
  const [busy, setBusy] = useState(false)

  const run = async (targets: CatalogedFile[], docRole: FileDocRole, archiveCards: boolean) => {
    if (!targets.length) return null
    setBusy(true)
    const res = await invoke<DocRoleUpdateResult>(IPC_CHANNELS.SOURCE_UPDATE_FILE_ROLE, {
      rawFileIds: targets.map((d) => d.id),
      docRole,
      archiveCards
    })
    setBusy(false)
    if (res) {
      await bootstrap()
      toast(roleToast(docRole, res.updated, res.archivedCards))
      onDone?.(docRole, res)
    }
    return res
  }

  const mutate = (targets: CatalogedFile[], docRole: FileDocRole) => {
    if (!targets.length) return
    if (docRole === 'noise' &&
        targets.some((d) => (d.activeCardCount ?? d.cardCount ?? 0) > 0)) {
      setConfirmDocs(targets)
      return
    }
    void run(targets, docRole, false)
  }

  return {
    mutate,
    run,
    confirmDocs,
    cancelConfirm: () => setConfirmDocs(null),
    acceptConfirm: (archiveCards: boolean) => {
      const targets = confirmDocs
      setConfirmDocs(null)
      if (targets) void run(targets, 'noise', archiveCards)
    },
    busy
  }
}

/**
 * In-app lightweight confirmation (never window.confirm) shown when dismissing
 * documents that still have active knowledge cards. Archiving them is opt-in.
 */
export const DocRoleConfirmModal: React.FC<{
  docs: CatalogedFile[]
  onCancel: () => void
  onConfirm: (archiveCards: boolean) => void
}> = ({ docs, onCancel, onConfirm }) => {
  const [archiveCards, setArchiveCards] = useState(false)
  const activeCards = docs.reduce((sum, d) => sum + (d.activeCardCount ?? d.cardCount ?? 0), 0)
  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <h2>舍弃文档确认 · 已选 {docs.length} 份</h2>
          <button className="btn ghost sm" onClick={onCancel}>
            <X size={16} />
          </button>
        </div>
        <div className="m-body stack">
          <div className="notice amber">
            将把所选 <strong>{docs.length}</strong> 份文档标记为 <strong>「已舍弃」</strong> 并人工锁定：
            后续增量扫描与 AI 重新分类都不会覆盖该决定。之后可在「已降级与舍弃」列表中一键恢复。
          </div>
          <div className="row wrap gap4">
            {docs.slice(0, 6).map((d) => (
              <span key={d.id} className="pill amber">{d.relPath.split('/').pop() || d.relPath}</span>
            ))}
            {docs.length > 6 && <span className="subtle">等共 {docs.length} 份</span>}
          </div>
          {activeCards > 0 && (
            <label className="field row gap8" style={{ cursor: 'pointer', alignItems: 'flex-start' }}>
              <input
                type="checkbox"
                style={{ width: 15, height: 15, marginTop: 3 }}
                checked={archiveCards}
                onChange={(e) => setArchiveCards(e.target.checked)}
              />
              <span>
                同时下线这些文档生成的 <strong>{activeCards}</strong> 张活跃知识卡片
                <span className="subtle" style={{ display: 'block', marginTop: 2 }}>
                  勾选后卡片将归档并移出三层知识库与检索；不勾选则卡片保留，仅文档被舍弃。被下线的卡片可随时重新提炼恢复。
                </span>
              </span>
            </label>
          )}
        </div>
        <div className="m-foot">
          <span className="subtle" style={{ marginRight: 'auto' }}>
            {archiveCards && activeCards > 0 ? `将同时下线 ${activeCards} 张活跃知识卡片` : '知识卡片保持不动'}
          </span>
          <button className="btn" onClick={onCancel}>取消</button>
          <button className="btn solid" onClick={() => onConfirm(archiveCards)}>
            <Archive size={14} /> 确认舍弃{docs.length > 1 ? ` ${docs.length} 份` : ''}
          </button>
        </div>
      </div>
    </div>
  )
}

/** Compact row action set: demote & dismiss in key view, restore in the demoted view. */
export const DocRoleInlineActions: React.FC<{
  docRole: FileDocRole
  docRoleLocked?: boolean
  busy?: boolean
  onMutate: (docRole: FileDocRole) => void
}> = ({ docRole, docRoleLocked, busy, onMutate }) => {
  if (docRole !== 'key' && docRoleLocked) {
    return (
      <button className="btn soft sm" disabled={busy} onClick={() => onMutate('key')} title="恢复后回到关键文档列表，并保持人工锁定">
        <RotateCcw size={12} /> 恢复为关键文档
      </button>
    )
  }
  return (
    <>
      <button className="btn ghost sm" disabled={busy} onClick={() => onMutate('reference')} title="移出关键文档列表，知识卡片保留不动">
        <FileMinus size={12} /> 设为非关键
      </button>
      <button className="btn ghost sm" disabled={busy} onClick={() => onMutate('noise')} title="标记为已舍弃并锁定，可选择同时下线关联知识卡片">
        <Archive size={12} /> 舍弃
      </button>
    </>
  )
}
