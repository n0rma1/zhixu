import { create } from 'zustand'
import { extractionBatches } from '@shared/personal-knowledge'
import type { KnowledgeCard, PersonalKnowledgeDraft } from '@shared/types/domain'

export type Candidate = PersonalKnowledgeDraft & { checked: boolean }

interface ExtractionJob {
  sources: KnowledgeCard[]
  batches: string[][]
  completed: number
  items: Candidate[]
  status: 'ready' | 'running' | 'pausing' | 'paused' | 'failed' | 'done'
}

interface ExtractionState {
  job: ExtractionJob | null
  prepare: (sources: KnowledgeCard[]) => void
  run: (
    extract: (ids: string[]) => Promise<PersonalKnowledgeDraft[] | null>,
    personal: KnowledgeCard[]
  ) => Promise<void>
  pause: () => void
  setItems: (items: Candidate[]) => void
  dismiss: () => void
}

// Keep the batch loop and editable results alive independently of the open dialog.
export const usePersonalExtraction = create<ExtractionState>((set, get) => ({
  job: null,
  prepare(sources) {
    if (get().job || !sources.length) return
    set({ job: { sources, batches: extractionBatches(sources), completed: 0, items: [], status: 'ready' } })
  },
  async run(extract, personal) {
    const initial = get().job
    if (!initial || !['ready', 'paused', 'failed'].includes(initial.status)) return
    const { batches } = initial
    set({ job: { ...initial, status: 'running' } })
    const seen = new Set([
      ...personal.map((c) => c.content.trim()),
      ...initial.items.map((c) => c.content.trim())
    ])
    for (let i = initial.completed; i < batches.length; i++) {
      const result = await extract(batches[i])
      const job = get().job
      // A cancelled request can finish after another extraction has started.
      if (!job || job.batches !== batches) return
      if (!result) {
        set({ job: { ...job, status: 'failed' } })
        return
      }
      const items = [...job.items]
      for (const draft of result) {
        if (seen.has(draft.content)) continue
        seen.add(draft.content)
        items.push({ ...draft, checked: true })
      }
      const completed = i + 1
      const status = completed === batches.length ? 'done' : job.status === 'pausing' ? 'paused' : 'running'
      set({ job: { ...job, completed, items, status } })
      if (status !== 'running') return
    }
  },
  pause() {
    const job = get().job
    if (job?.status === 'running') set({ job: { ...job, status: 'pausing' } })
  },
  setItems(items) {
    const job = get().job
    if (job) set({ job: { ...job, items } })
  },
  dismiss: () => set({ job: null })
}))
