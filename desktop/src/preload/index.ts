import { contextBridge, ipcRenderer } from 'electron'
import type { Action, ProbeInput } from '../models'

const unreadable=new Set<string>()
contextBridge.exposeInMainWorld('desktopWindow', {
  storage: {
    getItem(name:string){
      const data=ipcRenderer.sendSync('workspace:document',name)
      if(data===false){
        unreadable.add(name)
        throw new Error('读取桌面数据失败')
      }
      if(data!==null || name==='memory-v1')return data
      const old=localStorage.getItem(name)
      if(old!==null && !ipcRenderer.sendSync('workspace:document',name,old))unreadable.add(name)
      return old
    },
    setItem(name:string,value:string){
      if(unreadable.has(name)||!ipcRenderer.sendSync('workspace:document',name,value))throw new Error('保存桌面数据失败')
    }
  },
  weixin: (action:unknown) => ipcRenderer.invoke('wx:command',action),
  onWeixin: (kind:'state'|'task',callback:(data:unknown)=>void) => {
    if(kind!=='task'&&kind!=='state')throw Error()
    const listener=(_event:Electron.IpcRendererEvent,data:unknown)=>callback(data)
    ipcRenderer.on('wx:'+kind,listener)
    return ()=>{ipcRenderer.off('wx:'+kind,listener)}
  },
  privatePortal:(action:string,id?:string,index?:number,bytes?:Uint8Array,format?:string)=>ipcRenderer.invoke('private:portal',action,id,index,bytes,format),
  openWeb: (url:string) => ipcRenderer.invoke('workspace:openWeb',url),
  onApproval: (handler:(data:unknown)=>void) => {ipcRenderer.on('agent:approval',(_,data)=>handler(data))},
  onCodeProgress: (handler:(data:unknown)=>void) => {ipcRenderer.on('code:progress',(_,data)=>handler(data))},
  connectors: (request:unknown) => ipcRenderer.invoke('workspace:connectors',request),
  folders: (type:string,id?:number) => ipcRenderer.invoke("workspace:folders",type,id),
  media: (action:unknown) => ipcRenderer.invoke('workspace:media',action),
  testModel: (input:ProbeInput) => ipcRenderer.invoke('models:test',input),
  models: (action:Action) => ipcRenderer.invoke('models:action',action),
  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  close: () => ipcRenderer.send('window:close'),
  onMaximize: (update: (value: boolean) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, value: boolean) => update(value)
    ipcRenderer.on('window:state', listener)
    return () => ipcRenderer.off('window:state', listener)
  }
})
