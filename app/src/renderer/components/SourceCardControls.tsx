import React, { useEffect, useRef, useState } from 'react'
import { MoreHorizontal, RefreshCw, Trash2, Unlink } from 'lucide-react'
import { autoSyncLabel, formatLastSync, unbindToMixedLabel } from '@shared/source-actions'
import type { DataSource } from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'

/**
 * 目录卡片右侧的 `⋯` 更多菜单：收纳「立即重新扫描」「解绑转混合目录」「移除挂载」
 * 等低频操作，主操作区只保留一个核心主按钮。点击外部或 Esc 自动收起，
 * 配色全部使用主题变量，浅色 / 暗色主题通用。
 */
export const SourceMoreMenu: React.FC<{
  source: DataSource
  running: boolean
  onResync: () => void
  onRemove: () => void
}> = ({ source, running, onResync, onRemove }) => {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const setModal = useAppStore((s) => s.setModal)
  const mixed = source.mixed === true

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onPointerDown)
    }
  }, [open])

  return (
    <div className="source-more" ref={rootRef}>
      <button
        type="button"
        className={`btn sm ${open ? 'soft' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title="更多目录操作"
        onClick={() => setOpen((v) => !v)}
      >
        <MoreHorizontal size={14} />
      </button>
      {open && (
        <div className="source-more-panel" role="menu">
          <button
            type="button"
            role="menuitem"
            className="source-more-item"
            disabled={running}
            title="本地增量编目，不消耗模型 Token"
            onClick={() => {
              setOpen(false)
              onResync()
            }}
          >
            <RefreshCw size={13} /> 立即重新扫描
          </button>
          {!mixed && (
            <>
              <div className="source-more-sep" />
              <button
                type="button"
                role="menuitem"
                className="source-more-item"
                disabled={running}
                title="保留原文件与已有知识卡片归属，切换到智能归档工作台"
                onClick={() => {
                  setOpen(false)
                  setModal({ type: 'unbindToMixed', sourceId: source.id })
                }}
              >
                <Unlink size={13} /> {unbindToMixedLabel(source.tier)}
              </button>
            </>
          )}
          <div className="source-more-sep" />
          <button
            type="button"
            role="menuitem"
            className="source-more-item danger"
            disabled={running}
            title="仅解除挂载，不移动或删除磁盘原文件"
            onClick={() => {
              setOpen(false)
              onRemove()
            }}
          >
            <Trash2 size={13} /> 移除挂载
          </button>
        </div>
      )}
    </div>
  )
}

/** 副信息区的同步状态行：自动同步状态 + 上次扫描相对时间 + 极轻量刷新图标。 */
export const SourceSyncStatus: React.FC<{
  source: DataSource
  onResync: () => void
}> = ({ source, onResync }) => {
  const [syncing, setSyncing] = useState(false)
  return (
    <div className="row gap6" style={{ alignItems: 'center' }}>
      <span className="subtle">
        {autoSyncLabel(source.watchMode)} · {formatLastSync(source.lastSyncAt)}
      </span>
      <button
        type="button"
        className="kb-sync-refresh"
        disabled={syncing}
        title="立即增量扫描（本地编目，0 Token）"
        onClick={async () => {
          setSyncing(true)
          try {
            await onResync()
          } finally {
            setSyncing(false)
          }
        }}
      >
        <RefreshCw size={11} className={syncing ? 'spin' : ''} />
      </button>
    </div>
  )
}
