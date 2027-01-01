import { create } from 'zustand'
import { IPC_CHANNELS as IPC } from '@shared/ipc/channels'
import type { CatalogedFile, DocCategoryProposal } from '@shared/types/domain'
import { useAppStore } from './appStore'

const CLASSIFY_BATCH_SIZE = 24

type Row = DocCategoryProposal & { selected: boolean; edited: boolean }
interface Job {
  batches: string[][]
  completed: number
  rows: Row[]
  status: 'ready' | 'running' | 'failed' | 'done'
}
interface State {
  job: Job | null
  open: (docs: CatalogedFile[]) => void
  run: () => Promise<void>
  edit: (id: string, patch: Partial<Row>) => void
  toggleAll: (selected: boolean) => void
  apply: () => Promise<number>
  dismiss: () => void
}

export const useDocClassification = create<State>((set, get) => ({
  job: null,
  open(docs) {
    // Manually adjusted rows (method === 'manual') are never re-proposed.
    const ids = docs
      .filter((d) => d.docCategoryMethod !== 'manual')
      .map((d) => d.id)
    const batches: string[][] = []
    for (let i = 0; i < ids.length; i += CLASSIFY_BATCH_SIZE) {
      batches.push(ids.slice(i, i + CLASSIFY_BATCH_SIZE))
    }
    if (!batches.length) return
    set({ job: { batches, completed: 0, rows: [], status: 'ready' } })
    useAppStore.getState().setModal({ type: 'docClassify' })
  },
  async run() {
    const initial = get().job
    if (!initial || initial.status === 'running' || initial.status === 'done') return
    const { batches } = initial
    set({ job: { ...initial, status: 'running' } })
    for (let i = initial.completed; i < batches.length; i++) {
      const proposals = await useAppStore
        .getState()
        .invoke<DocCategoryProposal[]>(IPC.KB_CLASSIFY_DOCS_BATCH, { ids: batches[i] })
      const job = get().job
      if (!job || job.batches !== batches) return
      if (!proposals) {
        set({ job: { ...job, status: 'failed' } })
        return
      }
      const rows = [...job.rows, ...proposals.map((p) => ({ ...p, selected: true, edited: false }))]
      set({
        job: { ...job, rows, completed: i + 1, status: i + 1 === batches.length ? 'done' : 'running' }
      })
    }
  },
  edit(id, patch) {
    const job = get().job
    if (!job) return
    set({
      job: {
        ...job,
        rows: job.rows.map((r) => {
          if (id !== '*' && r.id !== id) return r
          const next = { ...r, ...patch }
          if (patch.newCategory) next.edited = true
          return next
        })
      }
    })
  },
  toggleAll(selected) {
    const job = get().job
    if (job) set({ job: { ...job, rows: job.rows.map((r) => ({ ...r, selected })) } })
  },
  async apply() {
    const job = get().job
    if (!job) return 0
    const items = job.rows
      .filter((r) => r.selected && r.newCategory)
      .map((r) => ({ id: r.id, category: r.newCategory, method: r.edited ? ('manual' as const) : ('ai' as const) }))
    if (!items.length) return 0
    const res = await useAppStore
      .getState()
      .invoke<{ updated: number }>(IPC.KB_CLASSIFY_DOCS_APPLY, { items })
    return res?.updated ?? 0
  },
  dismiss: () => set({ job: null })
}))
