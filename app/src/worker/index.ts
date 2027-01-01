import type { MessagePortMain } from 'electron'
import { ZhixuCoreService } from './core-service'
import { SourceJobCancelled } from './ingestion/source-jobs'

interface WorkerRpcRequest {
  type: 'rpc'
  reqId: string
  channel: string
  payload: unknown
}

interface WorkerInitMessage {
  type: 'init'
  dataDir: string
  appVersion: string
}

interface SecretReplyMessage {
  type: 'secret-reply'
  secretReqId: string
  value: string | null
}

let service: ZhixuCoreService | null = null
let mainPort: MessagePortMain | null = null
const pendingSecrets = new Map<string, (val: string | null) => void>()
let secretSeq = 0

function requestMainSecret(op: 'encrypt' | 'decrypt', value: string): Promise<string | null> {
  return new Promise((resolve) => {
    if (!mainPort) {
      resolve(null)
      return
    }
    const secretReqId = `sec_${++secretSeq}`
    pendingSecrets.set(secretReqId, resolve)
    mainPort.postMessage({ type: 'secret-req', secretReqId, op, value })
  })
}

process.parentPort.on('message', (event) => {
  const data = event.data as WorkerInitMessage | undefined
  if (data?.type === 'init' && event.ports.length > 0) {
    mainPort = event.ports[0]

    service = new ZhixuCoreService(
      data.dataDir,
      (eventName, payload) => {
        mainPort?.postMessage({ type: 'event', eventName, payload })
      },
      async (plain) => (await requestMainSecret('encrypt', plain)) || '',
      async (enc) => requestMainSecret('decrypt', enc),
      data.appVersion
    )
    service.startBackgroundSync()

    mainPort.on('message', async (msgEvt) => {
      const msg = msgEvt.data as WorkerRpcRequest | SecretReplyMessage
      if (msg.type === 'secret-reply') {
        const resolver = pendingSecrets.get(msg.secretReqId)
        if (resolver) {
          pendingSecrets.delete(msg.secretReqId)
          resolver(msg.value)
        }
        return
      }

      if (msg.type === 'rpc' && service) {
        try {
          const result = await service.handleRpc(msg.channel, msg.payload)
          mainPort?.postMessage({ type: 'rpc-reply', reqId: msg.reqId, ok: true, data: result })
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          mainPort?.postMessage({
            type: 'rpc-reply',
            reqId: msg.reqId,
            ok: false,
            code: err instanceof SourceJobCancelled ? err.code : 'INTERNAL_ERROR',
            message
          })
        }
      }
    })

    mainPort.start()
    mainPort.postMessage({ type: 'ready' })
  }
})

process.on('SIGTERM', () => {
  service?.dispose()
  process.exit(0)
})
