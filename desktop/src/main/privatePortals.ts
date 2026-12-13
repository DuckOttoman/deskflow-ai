import {app,BrowserWindow,ipcMain,session} from 'electron'
import {readFile} from 'node:fs/promises'
import {join,isAbsolute} from 'node:path'
import {randomUUID} from 'node:crypto'

type Portal={id:string,name:string,domain:string,links:{label:string,url:string}[]}
import {queryPage,topics,type Topic} from './portalQuery'
import type {Ask} from './approvals'
function permitted(url:string,domain:string){
  try{
    const u=new URL(url)
    return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(u.hostname===domain||u.hostname.endsWith('.'+domain))
  }catch{return false}
}
async function load(){
  const pointer=join(app.getPath('userData'),'private-sources.txt')
  const root=(await readFile(pointer,'utf8')).trim()
  if(!isAbsolute(root))throw Error()
  const rows:Portal[]=JSON.parse(await readFile(join(root,'portals.json'),'utf8'))
  for(const p of rows){
    if(!/^[a-z0-9-]+$/.test(p.id)||!/^[a-z0-9.-]+\.edu\.cn$/.test(p.domain)||!p.links.every(l=>permitted(l.url,p.domain)))throw Error()
  }
  return {rows,skills:await Promise.all(['schedule','review','affairs','award'].map(async id=>({id,source:await readFile(join(root,id,'SKILL.md'),'utf8')})))}
}

export function bindPrivatePortals(parent:BrowserWindow,ask:Ask,flags:()=>{enabled:boolean,page:boolean,read:boolean}){
  const config=load().catch(()=>({rows:[] as Portal[],skills:[]}))
  const active=new Map<string,BrowserWindow>()
  parent.on('closed',()=>{for(const w of active.values())w.destroy()})
  ipcMain.handle('private:portal',async(event,action:string,id:string,index:number)=>{
    if(event.senderFrame!==parent.webContents.mainFrame||event.senderFrame?.url!=='deskflow://app/')throw Error()
    const data=await config
    if(action==='list')return data
    if(action==='sessions')return Array.from(active.keys())
    const p=data.rows.find(r=>r.id===id)
    if(!p)throw Error()
    const previous=active.get(id)
    if(action==='clear'){
      previous?.destroy()
      return
    }
    if(!flags().enabled)throw Error('工具已暂停')
    if(!flags().page||action!=='open'||!Number.isInteger(index)||!p.links[index])throw Error('请检查网页阅读权限')
    const link=p.links[index]
    if(previous){
      previous.show()
      await previous.loadURL(link.url)
      return
    }
    const partition=session.fromPartition('portal-'+randomUUID())
    partition.setPermissionRequestHandler((_w,_p,done)=>done(false))
    partition.setPermissionCheckHandler(()=>false)
    partition.webRequest.onBeforeRequest((request,done)=>{
      const page=['mainFrame','subFrame'].includes(request.resourceType)
      done({cancel:page?!permitted(request.url,p.domain):request.url.startsWith('http:')})
    })
    const win=new BrowserWindow({width:1150,height:820,title:p.name,webPreferences:{session:partition,sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true}})
    active.set(id,win)
    win.setMenu(null)
    win.on('closed',()=>{active.delete(id);void partition.clearStorageData().catch(()=>{})})
    const web=win.webContents
    win.on('page-title-updated',e=>e.preventDefault())
    web.on('did-navigate',(_,url)=>{win.setTitle(p.name+'  ·  '+new URL(url).hostname+'  —  登录后保留此窗口，返回工作台提问')})
    web.setWindowOpenHandler(({url})=>{
      if(permitted(url,p.domain))void win.loadURL(url).catch(()=>{})
      return {action:'deny'}
    })
    await win.loadURL(link.url)
  })

  const running=new Set<string>()
  return async (args:Record<string,unknown>,signal:AbortSignal)=>{
    const id=String(args.school)
    const kind=String(args.topic) as Topic
    const school=(await config).rows.find(p=>p.id===id)
    const win=active.get(id)
    if(!school||!win||!Object.hasOwn(topics,kind)||!flags().read||!flags().page||!flags().enabled)return {failed:true,output:'未连接学校，请打开连接器并登录，检查读权限与网页权限'}
    if(running.has(id))return {failed:true,output:'该学校已有查询进行中'}
    running.add(id)
    try{
      const result=await queryPage(win,school.domain,kind,signal)
      if(signal.aborted||win.isDestroyed()||!flags().read)return {cancelled:true}
      parent.show();parent.focus()
      const approved=await ask({message:school.name+' · '+topics[kind]+'，允许发送给当前模型？',detail:result.host+'\n仅当前页，可能不含全部学期或分页。回复会保存在对话中。\n\n'+result.output,signal})
      if(!approved||win.isDestroyed()||!flags().enabled||!flags().page||!flags().read)return {cancelled:true}
      return {output:school.name+' · '+topics[kind]+' · '+result.host+' · 仅当前可见页\n'+result.output}
    }catch(error){
      if(error instanceof Error&&error.message.startsWith('请先在学校认证窗口'))return {failed:true,output:error.message}
      return {failed:true,output:'未能确认该校的'+topics[kind]+'数据，请检查登录、授权和校方栏目。不要推测结果。'}
    }finally{running.delete(id)}
  }
}
