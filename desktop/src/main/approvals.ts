import type { BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'

type Question={
  allowLabel?:string
  denyLabel?:string
  message:string
  detail:string
  signal:AbortSignal
  changes?:{value:string,added?:boolean,removed?:boolean}[]
  preview?:(signal:AbortSignal)=>Promise<string>
}
export type Ask=(question:Question)=>Promise<boolean>

export function approvals(window:BrowserWindow){
  const requests=new Map<string,(choice:string)=>void>()
  const cancel=()=>{for(const respond of requests.values())respond('deny')}
  window.webContents.on('did-start-navigation',event=>{if(event.isMainFrame&&!event.isSameDocument)cancel()})
  window.webContents.on('render-process-gone',cancel)
  window.on('closed',cancel)
  const ask:Ask=({signal,preview,...question})=>new Promise(resolve=>{
    if(signal.aborted||window.isDestroyed())return resolve(false)
    const id=randomUUID()
    const worker=new AbortController()
    let busy=false
    function send(data:object){
      if(!window.isDestroyed()&&!window.webContents.isDestroyed())window.webContents.send('agent:approval',{id,...data})
    }
    function finish(approved=false){
      if(!requests.delete(id))return
      signal.removeEventListener('abort',stop)
      worker.abort()
      resolve(approved)
      send({closed:true})
    }
    const stop=()=>finish()
    signal.addEventListener('abort',stop,{once:true})
    requests.set(id,async choice=>{
      if(choice==='deny')return finish()
      if(signal.aborted||busy)return
      if(choice==='allow')return finish(true)
      if(choice==='preview'&&preview){
        busy=true
        send({busy:true})
        let output
        try{output=await preview(worker.signal)}catch{output='沙盒启动失败'}
        busy=false
        if(requests.has(id))send({busy:false,output})
      }
    })
    send({...question,canRun:Boolean(preview)})
  })
  return {ask,respond:(id:string,choice:string)=>requests.get(id)?.(choice)}
}
