import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Bug,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FilePlus2,
  FileText,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  X
} from 'lucide-react'
import { TIER_LABELS } from '@shared/constants/playbooks'
import { IPC_CHANNELS, IPC_EVENTS } from '@shared/ipc/channels'
import type {
  Deliverable,
  KnowledgeTier,
  PromptSuggestion,
  PromptSuggestionResponse
} from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'

const tierBadge = (t: KnowledgeTier) =>
  t === 'personal' ? 'purple' : t === 'product' ? 'cyan' : 'blue'

function parseNonAgentNotice(raw: string): {
  kind: 'general' | 'batch' | null
  provider: string
  body: string
} {
  const m = raw.match(/^\[\[LLM_NON_AGENT:(general|batch):([^\]]+)\]\]\r?\n?([\s\S]*)$/)
  if (!m) return { kind: null, provider: '', body: raw }
  return {
    kind: m[1] as 'general' | 'batch',
    provider: m[2].trim(),
    body: m[3].trim()
  }
}

export const AiDock: React.FC = () => {
  const {
    activePage,
    kbTab,
    drawerOpen,
    drawerMode,
    drawerScope,
    focusDoc,
    activeProjectId,
    activeDelivId,
    projects,
    assistantSessions,
    activeSessionId,
    assistantMessages,
    recentActions,
    toggleDrawer,
    setDrawerMode,
    setDrawerScope,
    setFocusDoc,
    createAssistantSession,
    switchAssistantSession,
    deleteAssistantSession,
    setActiveSessionId,
    openDynamicCanvas,
    setPage,
    setKbTab,
    recordAction,
    invoke,
    bootstrap,
    openStudio,
    toast
  } = useAppStore()

  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [showHints, setShowHints] = useState(false)
  const [autoCollapseHint, setAutoCollapseHint] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [suggestions, setSuggestions] = useState<PromptSuggestion[]>([])
  const [suggestSource, setSuggestSource] = useState<'llm' | 'context'>('context')
  const [suggestContextLabel, setSuggestContextLabel] = useState('')
  const [suggestLoading, setSuggestLoading] = useState(false)

  // Live streaming & reasoning-vs-completed tracking
  const [pendingUserText, setPendingUserText] = useState<string | null>(null)
  const [streamingText, setStreamingText] = useState('')
  const [runStartedAt, setRunStartedAt] = useState<number | null>(null)
  const [elapsedSec, setElapsedSec] = useState(0)
  const [liveSteps, setLiveSteps] = useState<string[]>([])
  const [completedMeta, setCompletedMeta] = useState<
    Record<string, { elapsedSec: number; steps: string[]; finishedTime: string }>
  >({})
  const [expandedStepsIds, setExpandedStepsIds] = useState<Set<string>>(new Set())

  const wrapRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const autoTimerRef = useRef<number | null>(null)
  const suggestSeqRef = useRef(0)
  const activeStreamIdRef = useRef<string | null>(null)

  const fetchSuggestions = useCallback(
    async (opts?: { forceRefresh?: boolean; draftText?: string }) => {
      const seq = ++suggestSeqRef.current
      const payload = {
        activePage,
        kbTab,
        activeProjectId: activeProjectId || projects[0]?.id || null,
        activeDeliverableId: activePage === 'studio' ? activeDelivId || null : null,
        drawerMode,
        recentActions: recentActions.slice(-8),
        inputDraft: opts?.draftText ?? input
      }

      // 1. Instant real-data context baseline (<10ms) so pills never feel blank or stale
      if (!opts?.forceRefresh) {
        try {
          const fast = await window.zhixu.invoke<PromptSuggestionResponse>(
            IPC_CHANNELS.ASSISTANT_SUGGEST_PROMPTS,
            { ...payload, useLlm: false }
          )
          if (seq === suggestSeqRef.current && fast.ok && fast.data.suggestions.length > 0) {
            setSuggestions(fast.data.suggestions)
            setSuggestSource(fast.data.source)
            setSuggestContextLabel(fast.data.contextLabel)
          }
        } catch {
          // ignore
        }
      }

      // 2. Upgrade with live LLM intent prediction grounded on current page + recent actions
      setSuggestLoading(true)
      try {
        const res = await window.zhixu.invoke<PromptSuggestionResponse>(
          IPC_CHANNELS.ASSISTANT_SUGGEST_PROMPTS,
          { ...payload, useLlm: true, forceRefresh: Boolean(opts?.forceRefresh) }
        )
        if (seq === suggestSeqRef.current && res.ok && res.data.suggestions.length > 0) {
          setSuggestions(res.data.suggestions)
          setSuggestSource(res.data.source)
          setSuggestContextLabel(res.data.contextLabel)
        }
      } catch {
        // graceful fallback keeps fast baseline
      } finally {
        if (seq === suggestSeqRef.current) setSuggestLoading(false)
      }
    },
    [activePage, kbTab, activeProjectId, activeDelivId, drawerMode, recentActions, projects, input]
  )

  const sessionMessages = assistantMessages.filter(
    (m) => !activeSessionId || m.sessionId === activeSessionId
  )
  const activeSession = assistantSessions.find((s) => s.id === activeSessionId) || assistantSessions[0]

  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight
    }
  }, [sessionMessages.length, activeSessionId, drawerOpen, sending, streamingText, pendingUserText])

  // Subscribe to real-time token streaming chunks
  useEffect(() => {
    const unsub = window.zhixu.on(IPC_EVENTS.ASSISTANT_CHUNK, (payload) => {
      const data = payload as { streamId?: string; delta?: string }
      if (!data?.delta) return
      if (activeStreamIdRef.current && data.streamId && data.streamId !== activeStreamIdRef.current) {
        return
      }
      setStreamingText((prev) => prev + data.delta)
    })
    return () => unsub()
  }, [])

  // Live elapsed timer while model is reasoning / running
  useEffect(() => {
    if (!sending || !runStartedAt) {
      setElapsedSec(0)
      return
    }
    const timer = window.setInterval(() => {
      setElapsedSec(Math.max(1, Math.floor((Date.now() - runStartedAt) / 1000)))
    }, 500)
    return () => window.clearInterval(timer)
  }, [sending, runStartedAt])

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setShowHints(false)
      }
    }
    document.addEventListener('click', onDocClick)
    return () => {
      document.removeEventListener('click', onDocClick)
      if (autoTimerRef.current) window.clearTimeout(autoTimerRef.current)
    }
  }, [])

  // Refresh dynamic intent recommendations whenever context changes while hints are visible
  useEffect(() => {
    if (!showHints) return
    const timer = window.setTimeout(() => {
      fetchSuggestions()
    }, 180)
    return () => window.clearTimeout(timer)
  }, [showHints, activePage, kbTab, activeProjectId, activeDelivId, drawerMode, recentActions.length])

  // If user types a partial phrase while focused, refine suggestions after 600ms debounce
  useEffect(() => {
    if (!showHints || input.trim().length < 4) return
    const timer = window.setTimeout(() => {
      fetchSuggestions({ draftText: input })
    }, 600)
    return () => window.clearTimeout(timer)
  }, [input, showHints])

  const scheduleAutoCollapse = () => {
    if (autoTimerRef.current) window.clearTimeout(autoTimerRef.current)
    if (pinned) return
    setAutoCollapseHint(true)
    autoTimerRef.current = window.setTimeout(() => {
      setAutoCollapseHint(false)
      toggleDrawer(false)
    }, 2400)
  }

  const sendCommand = async (raw?: string, intentOverride?: PromptSuggestion['intent']) => {
    const text = (raw ?? input).trim()
    if (!text || sending) return
    setInput('')
    setShowHints(false)
    recordAction(`向 AI 发送指令：${text.slice(0, 26)}`)

    // 1. "记住：..." -> persist directly into Personal Knowledge Layer as writing habit
    if (intentOverride === 'habit' || /^(记住|习惯|偏好|以后写)[:：]/.test(text)) {
      const ruleText = text.replace(/^(记住|习惯|偏好|以后写)[:：]\s*/, '').trim()
      if (!ruleText) return
      setSending(true)
      const created = await invoke(IPC_CHANNELS.KB_CREATE_CARD, {
        tier: 'personal',
        cardType: '案例经验',
        title: `个人写作习惯 · ${ruleText.slice(0, 18)}`,
        content: ruleText,
        originLabel: '底部 AI 命令栏记住'
      })
      setSending(false)
      if (created) {
        await bootstrap()
        setPage('kb')
        setKbTab('profile')
        toast('已记住写作习惯并沉淀至「个人档案与习惯」')
      }
      return
    }

    const effectiveMode = intentOverride === 'debug' ? 'debug' : drawerMode
    if (intentOverride === 'debug' && drawerMode !== 'debug') {
      setDrawerMode('debug')
    }

    // 2. Keep page/workspace batch operation instructions in assistant execution pipeline (not canvas)
    const isBatchCommand =
      /(清空|批量|一键|统一|全部|所有|除了|不是|非.*的).*(归档|清理|清空|删除|移除|驳回|采纳|通过|入库|转.*待办|确认|改为|改成|标记|完成|勾销|解决|替代|创建|新建)|(帮我|请)?(把|将)?.*(归档|清理|清空|驳回|采纳|删除|勾销|转.*待办|批量确认|批量改)/i.test(
        text
      )

    // 3. Intent warrants LLM-driven Dynamic Canvas (skip when user pinned a specific key doc for direct Q&A)
    if (
      !focusDoc &&
      !isBatchCommand &&
      effectiveMode === 'qa' &&
      (intentOverride === 'draft' ||
        /(起草|编写|生成|制作|草拟).*(文档|方案|需求|设计|评估|用例|蓝图|PPT|ppt|原型|问卷|手册|纪要)|ppt-master|(盘点|梳理).*(风险|待确认|待办|冲突|清单)|(对比|比较|差异).*(方案|口径|冲突|版本|文档)/i.test(
          text
        ))
    ) {
      await openDynamicCanvas(text, {
        projectId: activeProjectId || projects[0]?.id || undefined
      })
      toast('已按意图动态装配专属工作画布')
      if (drawerOpen) scheduleAutoCollapse()
      return
    }

    // 4. Real streaming QA / Debug / Batch Op via local SQLite + FTS5 + Model Gateway
    const streamId = `ast_${Date.now()}`
    const started = Date.now()
    const steps = focusDoc
      ? [
          `定位关键文档《${focusDoc.title}》（${focusDoc.category}）原文片段`,
          '检索与问题最相关的文档章节与上下文锚点',
          '调用当前模型基于文档原文深度推理作答'
        ]
      : isBatchCommand
        ? [
            `识别当前页面上下文（${activePage}${kbTab ? ` / ${kbTab}` : ''}）`,
            '调用大模型将自然语言指令编译为精确筛选谓词',
            '在本地 SQLite 执行安全批量更新并回写页面状态'
          ]
        : [
            `按「${drawerScope}」范围检索本地 SQLite + FTS5 三层知识`,
            `路由至当前模型引擎进行${effectiveMode === 'debug' ? '代码与排障推理' : '流式分析作答'}`
          ]
    activeStreamIdRef.current = streamId
    setPendingUserText(text)
    setStreamingText('')
    setLiveSteps(steps)
    setRunStartedAt(started)
    setElapsedSec(1)
    setSending(true)
    toggleDrawer(true)
    setAutoCollapseHint(false)

    const res = await invoke<{ sessionId?: string; assistantMessage?: { id: string } }>(
      IPC_CHANNELS.ASSISTANT_SEND_STREAM,
      {
        streamId,
        sessionId: activeSessionId || undefined,
        mode: effectiveMode,
        scope: drawerScope,
        projectId: activeProjectId || projects[0]?.id || null,
        activePage,
        kbTab,
        activeDeliverableId: activePage === 'studio' ? activeDelivId || null : null,
        focusRawFileId: focusDoc?.rawFileId || null,
        focusDoc: focusDoc || null,
        question: text
      }
    )
    const durationSec = Math.max(0.1, Number(((Date.now() - started) / 1000).toFixed(1)))
    const finishedTime = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    if (res?.sessionId && res.sessionId !== activeSessionId) {
      setActiveSessionId(res.sessionId)
    }
    if (res?.assistantMessage?.id) {
      setCompletedMeta((prev) => ({
        ...prev,
        [res.assistantMessage!.id]: { elapsedSec: durationSec, steps, finishedTime }
      }))
    }
    await bootstrap()
    activeStreamIdRef.current = null
    setPendingUserText(null)
    setStreamingText('')
    setRunStartedAt(null)
    setSending(false)
  }

  const archiveReport = async (content: string) => {
    const doc = await invoke<Deliverable>(IPC_CHANNELS.ASSISTANT_ARCHIVE_TROUBLESHOOT, {
      projectId: activeProjectId || projects[0]?.id || null,
      title: `问题排查报告 · ${new Date().toISOString().slice(0, 10)}`,
      phenomenon: '来自全局 AI 助手排查会话',
      content
    })
    if (doc) {
      await bootstrap()
      toggleDrawer(false)
      openStudio(doc.id)
      toast('已归档为《问题排查报告》并在工作室打开')
    }
  }

  const clearHistory = async () => {
    await invoke(IPC_CHANNELS.ASSISTANT_CLEAR_HISTORY, {
      sessionId: activeSessionId || undefined
    })
    await bootstrap()
    toast('已清空当前会话消息')
  }

  const handleNewSession = async () => {
    if (sending) return
    await createAssistantSession()
  }

  const handleDeleteSession = async () => {
    if (sending || !activeSessionId || assistantSessions.length <= 1) return
    await deleteAssistantSession(activeSessionId)
  }

  const isDebug = drawerMode === 'debug'

  return (
    <div className="ai-float-wrap" ref={wrapRef}>
      {/* Collapsible Floating Conversation Sheet */}
      {drawerOpen && (
        <section className="ai-sheet">
          <div className="sheet-head">
            <div className="row wrap gap6 flex1">
              {isDebug ? (
                <Bug size={15} style={{ color: 'var(--amber-text)' }} />
              ) : (
                <Sparkles size={15} style={{ color: 'var(--brand-text)' }} />
              )}
              <select
                value={activeSession?.id || ''}
                onChange={(e) => switchAssistantSession(e.target.value)}
                disabled={sending}
                title="切换历史对话（将根据对话内容自动定位展示相关页面）"
                style={{
                  width: 'auto',
                  maxWidth: 210,
                  height: 27,
                  padding: '0 8px',
                  fontSize: 12,
                  fontWeight: 600
                }}
              >
                {assistantSessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}（{s.messageCount > 0 ? `${s.messageCount}条` : '新对话'}）
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn soft xs"
                style={{ height: 27, padding: '0 9px', fontSize: 11.5 }}
                onClick={handleNewSession}
                disabled={sending}
                title="创建一条全新的独立对话"
              >
                <Plus size={12} /> 新对话
              </button>
              <select
                value={drawerMode}
                onChange={(e) => setDrawerMode(e.target.value as 'qa' | 'debug')}
                style={{ width: 'auto', height: 27, padding: '0 8px', fontSize: 11.5 }}
              >
                <option value="qa">知识答疑 / 创作</option>
                <option value="debug">问题排查模式</option>
              </select>
              <select
                value={drawerScope}
                onChange={(e) => setDrawerScope(e.target.value as typeof drawerScope)}
                style={{ width: 'auto', height: 27, padding: '0 8px', fontSize: 11.5 }}
              >
                <option value="all">全部三层</option>
                <option value="project">当前项目</option>
                <option value="product">产品标准层</option>
                <option value="personal">个人通用层</option>
              </select>
              {autoCollapseHint && (
                <button
                  type="button"
                  className="pill blue"
                  onClick={() => {
                    setPinned(true)
                    setAutoCollapseHint(false)
                    if (autoTimerRef.current) window.clearTimeout(autoTimerRef.current)
                  }}
                >
                  画布已备好 · 点此固定展开
                </button>
              )}
            </div>
            <div className="row gap4">
              {sessionMessages.length > 0 && (
                <button
                  type="button"
                  className="dock-btn"
                  style={{ height: 26, padding: '0 8px', fontSize: 11 }}
                  onClick={clearHistory}
                  disabled={sending}
                  title="清空当前会话消息"
                >
                  <Trash2 size={12} /> 清空
                </button>
              )}
              {assistantSessions.length > 1 && (
                <button
                  type="button"
                  className="dock-btn"
                  style={{ height: 26, padding: '0 8px', fontSize: 11, color: 'var(--red-text)' }}
                  onClick={handleDeleteSession}
                  disabled={sending}
                  title="删除当前会话"
                >
                  <X size={12} /> 删除
                </button>
              )}
              <button
                type="button"
                className="dock-btn"
                style={{ height: 26, padding: '0 8px', fontSize: 11 }}
                onClick={() => toggleDrawer(false)}
              >
                收起 <ChevronDown size={12} />
              </button>
            </div>
          </div>

          <div className="sheet-body" ref={bodyRef}>
            {sessionMessages.length === 0 && (
              <div className="msg assistant">
                你好！我是知序 AI 助手。当前会话「{activeSession?.title || '新对话'}」已就绪：我会根据当前页面与近期操作推荐下一步动作，支持三层知识带出处答疑、页面批量操作、问题排查归档与免表单起草。切换历史会话时，界面会自动跳转到对应工作页面。
              </div>
            )}
            {sessionMessages.map((m) => {
              const parsed = m.role === 'assistant' ? parseNonAgentNotice(m.content) : null
              const meta = completedMeta[m.id]
              const isStepsOpen = expandedStepsIds.has(m.id)
              const timeStr =
                meta?.finishedTime ||
                (m.createdAt ? new Date(m.createdAt).toLocaleTimeString('zh-CN', { hour12: false }) : '')
              return (
              <div key={m.id} className={`msg ${m.role}`}>
                {m.role === 'assistant' && (
                  <div className="msg-status-bar">
                    <div className="row gap6">
                      <CheckCircle2 size={13} style={{ color: 'var(--green-text)' }} />
                      <span className="pill green" style={{ padding: '1px 7px', fontSize: 10.5 }}>
                        处理已完成
                      </span>
                      {meta && <span className="subtle mono">耗时 {meta.elapsedSec}s</span>}
                    </div>
                    <span className="subtle mono">{timeStr}</span>
                  </div>
                )}
                {m.role === 'assistant' && meta && meta.steps.length > 0 && (
                  <div className="reasoning-box">
                    <button
                      type="button"
                      className="reasoning-toggle"
                      onClick={() =>
                        setExpandedStepsIds((prev) => {
                          const next = new Set(prev)
                          if (next.has(m.id)) next.delete(m.id)
                          else next.add(m.id)
                          return next
                        })
                      }
                    >
                      <span>✓ 已完成 {meta.steps.length} 步推理与执行（点击{isStepsOpen ? '收起' : '查看'}过程）</span>
                      {isStepsOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                    </button>
                    {isStepsOpen && (
                      <div className="reasoning-steps">
                        {meta.steps.map((st, si) => (
                          <div key={si}>✓ {si + 1}. {st}</div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {parsed?.kind && (
                  <div
                    className={`notice ${parsed.kind === 'batch' ? 'amber' : 'blue'}`}
                    style={{
                      padding: '6px 10px',
                      marginBottom: 8,
                      fontSize: 11.5,
                      lineHeight: 1.45
                    }}
                  >
                    <strong>
                      {parsed.kind === 'batch'
                        ? '⚡ 非智能体能力 · 已调用大模型解析并执行页面批量操作'
                        : '✦ 非智能体能力 · 已调用通用大模型直接处理'}
                    </strong>
                    <span className="subtle" style={{ marginLeft: 6 }}>
                      （引擎：{parsed.provider}
                      {parsed.kind === 'general' ? ' · 当前问题超出本地三层知识库范围' : ''}）
                    </span>
                  </div>
                )}
                <div style={{ whiteSpace: 'pre-wrap' }}>{parsed ? parsed.body : m.content}</div>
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
                {m.role === 'assistant' && (
                  <div className="row wrap gap6" style={{ marginTop: 8 }}>
                    <button
                      className="btn ghost xs"
                      onClick={() => {
                        openDynamicCanvas((parsed ? parsed.body : m.content).slice(0, 220), {
                          projectId: activeProjectId || projects[0]?.id || undefined
                        })
                        toggleDrawer(false)
                      }}
                    >
                      <Sparkles size={12} /> 展开为动态画布
                    </button>
                    {m.mode === 'debug' && (
                      <button
                        className="btn soft xs"
                        onClick={() => archiveReport(parsed ? parsed.body : m.content)}
                      >
                        <FilePlus2 size={12} /> 归档为《问题排查报告》↗
                      </button>
                    )}
                  </div>
                )}
              </div>
              )
            })}
            {sending && pendingUserText && <div className="msg user">{pendingUserText}</div>}
            {sending && (
              <div
                className="msg assistant"
                style={{ borderColor: 'var(--brand)', boxShadow: '0 0 0 2px rgba(108,92,231,0.12)' }}
              >
                <div className="msg-status-bar running">
                  <div className="row gap6">
                    <Loader2 size={13} className="spin" style={{ color: 'var(--brand-text)' }} />
                    <span className="pill blue" style={{ padding: '1px 7px', fontSize: 10.5 }}>
                      模型推理处理中…
                    </span>
                  </div>
                  <span className="mono" style={{ color: 'var(--brand-text)', fontWeight: 700 }}>
                    已耗时 {elapsedSec}s
                  </span>
                </div>
                {liveSteps.length > 0 && (
                  <div className="reasoning-box">
                    <div className="reasoning-steps" style={{ borderTop: 'none' }}>
                      {liveSteps.map((st, si) => (
                        <div key={si}>
                          {si < liveSteps.length - 1 ? '✓' : '⋯'} {si + 1}. {st}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {streamingText ? (
                  <div style={{ whiteSpace: 'pre-wrap' }}>
                    {parseNonAgentNotice(streamingText).body || streamingText}
                    <span className="stream-cursor" />
                  </div>
                ) : (
                  <div className="subtle">等待模型返回首个 Token，请稍候…</div>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Dynamic Context + Action-Trail + LLM Intent Recommendations */}
      {showHints && (
        <div
          className="stack gap6"
          style={{ pointerEvents: 'auto', alignItems: 'center' }}
        >
          <div
            className="row gap6"
            style={{
              fontSize: 11,
              color: 'var(--text-3)',
              background: 'var(--surface)',
              backdropFilter: 'blur(12px)',
              padding: '2px 10px',
              borderRadius: 999,
              border: '1px solid var(--border)'
            }}
          >
            <Sparkles size={11} style={{ color: 'var(--brand-text)' }} />
            <span>
              {suggestLoading
                ? `正在结合「${suggestContextLabel || '当前上下文'}」与前置操作推理意图…`
                : suggestSource === 'llm'
                  ? `模型实时意图推荐 · ${suggestContextLabel}`
                  : `上下文动态推荐 · ${suggestContextLabel || '当前工作区'}`}
            </span>
            <button
              type="button"
              onClick={() => fetchSuggestions({ forceRefresh: true })}
              disabled={suggestLoading}
              title="重新基于当前页面与近期操作生成推荐"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
                color: 'var(--brand-text)',
                fontWeight: 600,
                fontSize: 11
              }}
            >
              <RefreshCw size={10} /> 换一批
            </button>
          </div>

          <div className="float-hints">
            {suggestions.map((item, idx) => (
              <button
                key={`${item.label}_${idx}`}
                type="button"
                className="hint-pill"
                title={`${item.reason}（点击执行：${item.prompt}）`}
                onClick={() => sendCommand(item.prompt, item.intent)}
              >
                ✦ {item.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Pinned Key Document Focus Banner */}
      {focusDoc && (
        <div
          className="row between gap8"
          style={{
            pointerEvents: 'auto',
            padding: '6px 12px',
            borderRadius: 11,
            background: 'var(--brand-soft)',
            border: '1px solid var(--brand)',
            fontSize: 12
          }}
        >
          <div className="row gap6 ellipsis">
            <FileText size={13} style={{ color: 'var(--brand-text)', flexShrink: 0 }} />
            <span className="pill blue" style={{ fontSize: 10.5 }}>
              {focusDoc.category}
            </span>
            <strong className="ellipsis">
              当前聚焦文档：《{focusDoc.title}》（提问将直接基于本文档原文作答）
            </strong>
          </div>
          <button
            type="button"
            className="btn ghost xs"
            onClick={() => setFocusDoc(null)}
            title="退出单文档聚焦，恢复三层知识全局提问"
          >
            <X size={12} /> 退出聚焦
          </button>
        </div>
      )}

      {/* Bottom Floating Glass Command Dock */}
      <div className="ai-dock">
        <div className="dock-ic" title="AI 助手与动态画布命令栏">
          <Sparkles size={16} />
        </div>
        <input
          type="text"
          className="dock-input"
          value={input}
          onFocus={() => setShowHints(true)}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && sendCommand()}
          placeholder={
            focusDoc
              ? `针对《${focusDoc.title}》直接提问（例如：总结核心架构、列出边界条件与遗漏风险）…`
              : isDebug
                ? '输入报错日志或异常现象，关联历史案例与源码线索排查…'
                : '直接说想写的交付物、提问三层知识、排查报错或输入「记住：…」沉淀习惯…'
          }
        />
        <button
          type="button"
          className="dock-btn"
          title={`共 ${assistantSessions.length} 个对话，点击展开切换或新建`}
          onClick={() => {
            setPinned(true)
            setAutoCollapseHint(false)
            toggleDrawer()
          }}
        >
          <MessageSquare size={13} />
          <span>会话</span>
          {assistantSessions.length > 0 && (
            <span className="pill blue" style={{ padding: '0 6px', fontSize: 10.5 }}>
              {assistantSessions.length}
            </span>
          )}
        </button>
        <button
          type="button"
          className="dock-send"
          disabled={sending}
          onClick={() => sendCommand()}
        >
          {sending ? <Loader2 size={13} className="spin" /> : <Send size={13} />}
          <span>{sending ? `推理中 ${elapsedSec}s` : '发送'}</span>
        </button>
      </div>
    </div>
  )
}
