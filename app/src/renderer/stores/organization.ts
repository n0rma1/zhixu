import { create } from 'zustand'
import { scopeOf, type Proposal } from '@shared/knowledge-library'
import { IPC_CHANNELS as IPC } from '@shared/ipc/channels'
import type { KnowledgeCard } from '@shared/types/domain'
import { useAppStore } from './appStore'

type Row = Proposal & { selected: boolean }
interface Job {
  batches: string[][]
  completed: number
  rows: Row[]
  status: 'ready' | 'running' | 'failed' | 'done'
}
interface State {
  job: Job | null
  open: (cards: KnowledgeCard[]) => void
  run: () => Promise<void>
  edit: (id: string, patch: Partial<Row>) => void
  dismiss: () => void
}

export const useOrganization = create<State>((set, get) => ({
  job: null,
  open(cards) {
    if (!get().job) {
      const groups = new Map<string, string[]>()
      for (const card of cards) {
        const key = scopeOf(card)
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key)!.push(card.id)
      }
      const batches: string[][] = []
      for (const group of groups.values()) {
        for (let i = 0; i < group.length; i += 16) batches.push(group.slice(i, i + 16))
      }
      if (!batches.length) return
      set({ job: { batches, completed: 0, rows: [], status: 'ready' } })
    }
    useAppStore.getState().setModal({ type: 'organize' })
  },
  async run() {
    const initial = get().job
    if (!initial || initial.status === 'running' || initial.status === 'done') return
    const { batches } = initial
    set({ job: { ...initial, status: 'running' } })
    for (let i = initial.completed; i < batches.length; i++) {
      const scopes = new Map(useAppStore.getState().cards.map(c => [c.id, scopeOf(c)]))
      const previous = (get().job?.rows || []).filter(row => row.selected && scopes.has(row.id) &&
        scopes.get(row.id) === scopes.get(batches[i][0])).slice(-80).map(({ id, path }) => ({ id, path }))
      const preview = await useAppStore.getState().invoke<Proposal[]>(IPC.KB_ORGANIZE, { ids: batches[i], previous })
      const job = get().job
      if (!job || job.batches !== batches) return
      if (!preview) {
        set({ job: { ...job, status: 'failed' } })
        return
      }
      const rows = [...job.rows, ...preview.map((r) => ({ ...r, selected: r.method !== 'manual' }))]
      set({ job: { ...job, rows, completed: i + 1, status: i + 1 === batches.length ? 'done' : 'running' } })
    }
  },
  edit(id, patch) {
    const job = get().job
    if (job) set({ job: { ...job, rows: job.rows.map((r) => r.id === id || id === '*' ? { ...r, ...patch } : r) } })
  },
  dismiss: () => set({ job: null })
}))
