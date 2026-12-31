import { afterEach, expect, it, vi } from 'vitest'
import type { KnowledgeCard } from '../../src/shared/types/domain'
import { usePersonalExtraction } from '../../src/renderer/stores/personalExtraction'

const state = usePersonalExtraction.getState
const cards = Array.from({ length: 24 }, (_, i) => ({
  id: String(i), tier: 'product', productId: 'product-a', projectId: null
} as KnowledgeCard))
const draft = (id: string) => ({
  sourceCardId: id, sourceUpdatedAt: 'test', title: id, content: '经验' + id
})

afterEach(() => state().dismiss())

it('continues across batches without a dialog and keeps edits when the job is reopened', async () => {
  state().prepare(cards)
  const extract = vi.fn(async (ids: string[]) => {
    if (ids[0] === '8') {
      state().prepare(cards.slice(0, 2))
      state().setItems([{ ...draft('0'), title: '已编辑', checked: false }])
    }
    return [draft(ids[0])]
  })
  await Promise.all([state().run(extract, []), state().run(extract, [])])
  expect(extract).toHaveBeenCalledTimes(3)
  expect(state().job).toMatchObject({ status: 'done', completed: 3 })
  expect(state().job?.items).toHaveLength(3)
  expect(state().job?.items[0]).toMatchObject({ title: '已编辑', checked: false })
})

it('retains progress through a pause and retries only the failed batch', async () => {
  state().prepare(cards)
  await state().run(async () => {
    state().pause()
    return [draft('0')]
  }, [])
  expect(state().job).toMatchObject({ status: 'paused', completed: 1 })
  await state().run(async () => null, [])
  expect(state().job).toMatchObject({ status: 'failed', completed: 1 })
  const retry = vi.fn(async (ids: string[]) => [draft(ids[0])])
  await state().run(retry, [])
  expect(retry.mock.calls.map(([ids]) => ids[0])).toEqual(['8', '16'])
  expect(state().job?.items).toHaveLength(3)
})

it('discards late responses after cancellation without affecting the next task', async () => {
  state().prepare(cards)
  const extract = vi.fn(async () => [draft('0')])
  const pending = state().run(extract, [])
  state().dismiss()
  state().prepare(cards.slice(8))
  await pending
  expect(extract).toHaveBeenCalledTimes(1)
  expect(state().job).toMatchObject({ status: 'ready', completed: 0, items: [] })
})

it('keeps the failed batch and diagnostic while minimized and clears it only on retry', async () => {
  state().prepare(cards)
  const failure = vi.fn(async (ids: string[]) => {
    if (ids[0] === '8') throw new Error('HTTP 502')
    return [draft(ids[0])]
  })
  await state().run(failure, [])
  state().prepare(cards)
  state().selectProvider('codex')
  expect(state().job).toMatchObject({ completed: 1, status: 'failed', error: 'HTTP 502', providerId: 'codex' })
  const retry = vi.fn(async (ids: string[]) => [draft(ids[0])])
  await state().run(retry, [])
  expect(retry.mock.calls.map(([ids]) => ids[0])).toEqual(['8', '16'])
  expect(state().job?.items).toHaveLength(3)
  expect(state().job?.error).toBeUndefined()
})
