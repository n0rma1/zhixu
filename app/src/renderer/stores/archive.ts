import { create } from 'zustand'
import type { ArchiveAction, ArchiveReport } from '@shared/archive'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import { useSourceJobs, isActive } from './sourceJobs'
import { useAppStore } from './appStore'

export interface ArchiveProgress { sourceId:string;current:number;total:number;file:string }
interface ArchiveState {
  sourceId:string
  busy:boolean
  action?:ArchiveAction['action']
  error:string
  progress?:ArchiveProgress
  report:ArchiveReport|null
  open:(sourceId:string,op?:ArchiveAction)=>void
  run:(sourceId:string,op:ArchiveAction)=>Promise<ArchiveReport|null>
  minimize:()=>void
  finish:()=>void
}

export const useArchive = create<ArchiveState>((set,get)=>({
  sourceId:'', busy:false, error:'', report:null,
  open(sourceId,op) {
    const app = useAppStore.getState()
    if (get().busy && get().sourceId !== sourceId) return app.toast('请先等待当前归档任务完成或暂停')
    app.setModal({type:'archive',sourceId})
    if (op) void get().run(sourceId,op)
  },
  async run(sourceId,op) {
    const pause = op.action === 'pause'
    if (get().busy && !pause) return null
    // 静默任务（本地 0-Token 扫描）同样占用该目录，须一并避让。
    if (!pause && op.action !== 'list' &&
      [...useSourceJobs.getState().jobs, ...useSourceJobs.getState().silent].some(job =>
        job.sourceId === sourceId && isActive(job))) {
      useAppStore.getState().toast('该目录仍有任务在运行，请先等待完成或取消任务')
      return null
    }
    if (!pause) set({sourceId, busy:true, action:op.action, error:'', progress:undefined,
      report:get().sourceId === sourceId ? get().report : null})
    try {
      const result = await window.zhixu.invoke<ArchiveReport>(IPC_CHANNELS.SOURCE_ARCHIVE,{sourceId,...op})
      if (!result.ok && result.code === 'JOB_CANCELLED' && !pause) {
        const app = useAppStore.getState()
        app.toast('已取消整理任务，已保存的结果将保留')
        const latest = await window.zhixu.invoke<ArchiveReport>(IPC_CHANNELS.SOURCE_ARCHIVE,{sourceId,action:'list'})
        if (!latest.ok) throw new Error(latest.message)
        set({report:{ ...latest.data, message: '本次扫描已取消，已保存的结果将保留。' }})
        return null
      }
      if (!result.ok) throw new Error(result.message)
      if (!pause) {
        if (op.action === 'cancel') {
          const jobs = useSourceJobs.getState()
          const paused = jobs.jobs.find(j => j.sourceId === sourceId && j.status === 'paused')
          if (paused) jobs.dismiss(paused.jobId)
        }
        set({report:result.data})
        if (op.action !== 'list') await useAppStore.getState().bootstrap()
      }
      return result.data
    } catch (err) {
      set({error:err instanceof Error ? err.message : '归档未完成，请重试'})
      return null
    } finally {
      if (!pause) set({busy:false,action:undefined,progress:undefined})
    }
  },
  minimize(){ useAppStore.getState().closeModal() },
  finish(){
    if (get().busy) return get().minimize()
    const jobs = useSourceJobs.getState()
    for (const job of jobs.jobs) {
      if (job.jobType === 'archive_scan' && job.sourceId === get().sourceId && !isActive(job)) jobs.dismiss(job.jobId)
    }
    set({sourceId:'',report:null,error:'',progress:undefined})
    useAppStore.getState().closeModal()
  }
}))
