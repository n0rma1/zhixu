import { create } from 'zustand'
import type { ArchiveAction, ArchiveReport } from '@shared/archive'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import { useAppStore } from './appStore'

export interface ArchiveProgress { sourceId:string;current:number;total:number;file:string }
interface ArchiveState {
  sourceId:string
  busy:boolean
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
    if (!pause) set({sourceId, busy:true,error:'', progress:undefined,
      report:get().sourceId === sourceId ? get().report : null})
    try {
      const result = await window.zhixu.invoke<ArchiveReport>(IPC_CHANNELS.SOURCE_ARCHIVE,{sourceId,...op})
      if (!result.ok) throw new Error(result.message)
      if (!pause) {
        set({report:result.data})
        if (op.action !== 'list') await useAppStore.getState().bootstrap()
      }
      return result.data
    } catch (err) {
      set({error:err instanceof Error ? err.message : '归档未完成，请重试'})
      return null
    } finally {
      if (!pause) set({busy:false,progress:undefined})
    }
  },
  minimize(){ useAppStore.getState().closeModal() },
  finish(){
    if (get().busy) return get().minimize()
    set({sourceId:'',report:null,error:'',progress:undefined})
    useAppStore.getState().closeModal()
  }
}))
