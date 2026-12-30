import React, { useEffect, useRef, useState } from 'react'
import { Bot, Bug, FilePlus2, Send, Trash2, X } from 'lucide-react'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import { TIER_LABELS } from '@shared/constants/playbooks'
import type { Deliverable, KnowledgeTier } from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'

const tierBadge = (t: KnowledgeTier) =>
  t === 'personal' ? 'purple' : t === 'product' ? 'cyan' : 'blue'

export const AiDrawer: React.FC = () => {
  const {
    drawerOpen,
    drawerMode,
    drawerScope,
    activeProjectId,
    assistantMessages,
    toggleDrawer,
    setDrawerMode,
    setDrawerScope,
    invoke,
    bootstrap,
    openStudio,
    toast
  } = useAppStore()

  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [assistantMessages, drawerOpen])

  if (!drawerOpen) return null

  const isDebug = drawerMode === 'debug'

  const sendQuestion = async (q?: string) => {
    const question = (q ?? input).trim()
    if (!question || sending) return
    setInput('')
    setSending(true)
    await invoke(IPC_CHANNELS.ASSISTANT_SEND_STREAM, {
      mode: drawerMode,
      scope: drawerScope,
      projectId: activeProjectId || null,
      question
    })
    await bootstrap()
    setSending(false)
  }

  const archiveReport = async (content: string) => {
    const doc = await invoke<Deliverable>(IPC_CHANNELS.ASSISTANT_ARCHIVE_TROUBLESHOOT, {
      projectId: activeProjectId,
      title: `问题排查报告 · ${new Date().toISOString().slice(0, 10)}`,
      phenomenon: '来自全局 AI 助手排查会话',
      content
    })
    if (doc) {
      await bootstrap()
      openStudio(doc.id)
      toast('已归档为《问题排查报告》并在工作室打开')
    }
  }

  const clearHistory = async () => {
    await invoke(IPC_CHANNELS.ASSISTANT_CLEAR_HISTORY)
    await bootstrap()
    toast('已清空对话历史')
  }

  return (
    <aside className="ai-drawer">
      <div className="drawer-head stack gap8">
        <div className="between">
          <div className="row gap6">
            {isDebug ? <Bug size={16} /> : <Bot size={16} />}
            <strong>AI 助手 · {isDebug ? '问题排查模式' : '知识答疑模式'}</strong>
          </div>
          <div className="row gap4">
            <button className="btn ghost xs" onClick={clearHistory} title="清空会话">
              <Trash2 size={13} />
            </button>
            <button className="btn ghost xs" onClick={() => toggleDrawer(false)} title="关闭">
              <X size={15} />
            </button>
          </div>
        </div>
        <div className="between gap6">
          <div className="tabs">
            <button className={!isDebug ? 'on' : ''} onClick={() => setDrawerMode('qa')}>
              知识答疑
            </button>
            <button className={isDebug ? 'on' : ''} onClick={() => setDrawerMode('debug')}>
              问题排查
            </button>
          </div>
          <select
            value={drawerScope}
            onChange={(e) => setDrawerScope(e.target.value as typeof drawerScope)}
            style={{ maxWidth: 136, padding: '4px 6px', fontSize: 12 }}
          >
            <option value="project">当前项目</option>
            <option value="product">产品标准层</option>
            <option value="personal">个人通用层</option>
            <option value="all">全部三层</option>
          </select>
        </div>
      </div>

      <div className="drawer-body" ref={listRef}>
        {assistantMessages.length === 0 && (
          <div className="msg assistant">
            你好！我是知序桌面端 AI 助手。你可以按三层知识（当前项目 / 产品标准层 / 个人通用层）带出处提问，或切换到「问题排查」模式关联历史案例与代码线索分析问题。
          </div>
        )}
        {assistantMessages.map((m) => (
          <div key={m.id} className={`msg ${m.role}`}>
            <div style={{ whiteSpace: 'pre-wrap' }}>{m.content}</div>
            {m.citations.length > 0 && (
              <div
                className="stack gap4"
                style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--border)' }}
              >
                {m.citations.map((c, idx) => (
                  <div key={`${c.cardId}_${idx}`} style={{ fontSize: 11.5 }}>
                    <span className={`pill ${tierBadge(c.tier)}`} style={{ fontSize: 10.5 }}>
                      [{idx + 1}] {TIER_LABELS[c.tier]}
                    </span>{' '}
                    <strong>{c.title}</strong>{' '}
                    <span className="mono subtle">{c.origin}</span>
                  </div>
                ))}
              </div>
            )}
            {m.role === 'assistant' && m.mode === 'debug' && (
              <div style={{ marginTop: 8 }}>
                <button className="btn soft xs" onClick={() => archiveReport(m.content)}>
                  <FilePlus2 size={12} /> 归档为问题排查报告
                </button>
              </div>
            )}
          </div>
        ))}
        {sending && <div className="msg assistant subtle">正在检索三层知识并生成回复…</div>}
      </div>

      <div className="drawer-foot stack gap8">
        <div className="row wrap gap4">
          {isDebug ? (
            <>
              <button
                className="btn ghost xs"
                onClick={() => sendQuestion('请根据当前知识库梳理高频异常与排查步骤')}
              >
                历史排查案例检索
              </button>
              <button
                className="btn ghost xs"
                onClick={() => sendQuestion('接口参数或规则与需求文档不一致时如何定位？')}
              >
                规则与实现差异排查
              </button>
            </>
          ) : (
            <>
              <button
                className="btn ghost xs"
                onClick={() => sendQuestion('总结当前项目的核心业务规则与待确认事项')}
              >
                汇总当前项目规则
              </button>
              <button
                className="btn ghost xs"
                onClick={() => sendQuestion('检索个人通用层中可复用的交付经验与评估参考')}
              >
                检索个人经验沉淀
              </button>
            </>
          )}
        </div>
        <div className="row gap6">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && sendQuestion()}
            placeholder={
              isDebug
                ? '输入报错日志或异常现象，关联案例与源码排查…'
                : '输入问题，按三层知识检索带出处回答…'
            }
          />
          <button className="btn solid sm" disabled={sending} onClick={() => sendQuestion()}>
            <Send size={13} />
          </button>
        </div>
      </div>
    </aside>
  )
}
