import { setImmediate } from 'node:timers/promises'

// Worker IPC cancellation must be able to run even between synchronous fast paths.
export async function checkpoint(signal?: AbortSignal) {
  signal?.throwIfAborted()
  await setImmediate()
  signal?.throwIfAborted()
}

// Libraries that do not accept an AbortSignal (and providers slow to acknowledge
// it) must not hold up the queue. Their eventual result cannot reach persistence.
export async function interruptible<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  let abort!: () => void
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
  })
  try {
    return await Promise.race([work, cancelled])
  } finally {
    signal.removeEventListener('abort', abort)
    signal.throwIfAborted()
  }
}
