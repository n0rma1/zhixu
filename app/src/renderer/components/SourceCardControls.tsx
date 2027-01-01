import React, { useRef, useState } from 'react'
import { MoreHorizontal, RefreshCw, Trash2, Unlink } from 'lucide-react'
import { autoSyncLabel, formatLastSync, unbindToMixedLabel } from '@shared/source-actions'
import type { DataSource } from '@shared/types/domain'
import { FloatingMenu } from './FloatingMenu'
import { isActive, useSourceJobs } from '../stores/sourceJobs'
import { useAppStore } from '../stores/appStore'

/**
 * 目录卡片右侧的 `⋯` 更多菜单：收纳「立即重新扫描」「解绑转混合目录」「移除挂载」
 * 等低频操作，主操作区只保留一个核心主按钮。菜单经 FloatingMenu 传送到
 * document.body 以 position:fixed 定位（底部空间不足自动向上翻转），
 * 任何卡片 / 列表容器都不会遮挡；点击外部或 Esc 自动收起，
 * 配色全部使用主题变量，浅色 / 暗色主题通用。
 */
export const SourceMoreMenu: React.FC<{
  source: DataSource
  running: boolean
  onResync: () => void
  onRemove: () => void
}> = ({ source, running, onResync, onRemove }) => {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const setModal = useAppStore((s) => s.setModal)
  const mixed = source.mixed === true

  return (
    <div className="source-more">
      <button
        type="button"
        ref={triggerRef}
        className={`btn sm ${open ? 'soft' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title="更多目录操作"
        onClick={() => setOpen((v) => !v)}
      >
        <MoreHorizontal size={14} />
      </button>
      <FloatingMenu
        anchorRef={triggerRef}
        open={open}
        onClose={() => setOpen(false)}
        className="float-menu"
        minWidth={236}
      >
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
              title="保留原文件与已有知识卡片归属，切换到「整理与提炼」混合目录视图"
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
      </FloatingMenu>
    </div>
  )
}

/** 副信息区的同步状态行：自动同步状态 + 上次扫描相对时间 + 极轻量刷新图标。 */
export const SourceSyncStatus: React.FC<{
  source: DataSource
  onResync: () => void
}> = ({ source, onResync }) => {
  const [syncing, setSyncing] = useState(false)
  // 本地 0-Token 静默扫描不进右下角队列：只在卡片状态行展示「正在扫描…」。
  const silentJob = useSourceJobs(s => s.silent.find(j => isActive(j) && j.sourceId === source.id))
  const scanning = syncing || !!silentJob
  return (
    <div className="row gap6" style={{ alignItems: 'center' }}>
      <span className="subtle">
        {autoSyncLabel(source.watchMode)} · {scanning ? '正在扫描…' : formatLastSync(source.lastSyncAt)}
      </span>
      <button
        type="button"
        className="kb-sync-refresh"
        disabled={scanning}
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
        <RefreshCw size={11} className={scanning ? 'spin' : ''} />
      </button>
    </div>
  )
}
