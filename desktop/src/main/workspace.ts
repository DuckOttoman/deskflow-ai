import { approvals } from './approvals'
import { bindWeixin } from './weixin'
import { bindConnectors } from './connectors'
import { basename, extname } from 'node:path'
import { readFile, stat } from 'node:fs/promises'
import { dialog, shell, ipcMain, type BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { DatabaseSync } from 'node:sqlite'

type Media = {
  id:string
  generated?:boolean
  outputs?:string[]
  expired?:boolean
  trashedAt?:number
  bytes?:ArrayBuffer
}
type MediaAction =
  | {type:'list'}
  | {type:'read',id:string}
  | {type:'put'|'import',row:Media}
  | {type:'move',id:string,trash:boolean,fallback?:Media,metadata?:{name:string,kind:string,generated:boolean}}

const retention=14*24*60*60*1000
const documents=new Set(['deskflow-ui-v1','deskflow-prompt-library-v1','memory-v1'])

export function bindWorkspace(window:BrowserWindow,path:string){
  const db=new DatabaseSync(path)
  const queue=approvals(window)
  bindConnectors(window,db,queue)
  const stopWeixin=bindWeixin(window,db,queue.ask)
  db.exec(`
    CREATE TABLE IF NOT EXISTS documents (name TEXT PRIMARY KEY, content TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS media (
      id TEXT PRIMARY KEY, metadata TEXT NOT NULL, bytes BLOB, trashed INTEGER
    );
  `)
  const read=db.prepare('SELECT content FROM documents WHERE name=?')
  const save=db.prepare('INSERT OR REPLACE INTO documents VALUES (?,?)')
  const put=db.prepare('INSERT OR REPLACE INTO media VALUES (?,?,?,?)')
  const insert=db.prepare('INSERT OR IGNORE INTO media VALUES (?,?,?,?)')
  const find=db.prepare('SELECT metadata, trashed FROM media WHERE id=?')
  const update=db.prepare('UPDATE media SET metadata=?,trashed=? WHERE id=?')
  const content=db.prepare('SELECT bytes FROM media WHERE id=? AND trashed IS NULL')
  const all=db.prepare('SELECT id,metadata,trashed FROM media')
  const allowed=(event:IpcMainEvent|IpcMainInvokeEvent)=>
    event.senderFrame===window.webContents.mainFrame && event.senderFrame?.url==='deskflow://app/'

  ipcMain.handle('workspace:openWeb',async(event,href:string)=>{
    if(!allowed(event)||typeof href!=='string'||href.length>8192)return
    const url=new URL(href)
    if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return
    const answer=await queue.ask({message:'使用系统浏览器打开？',detail:url.href,signal:new AbortController().signal,allowLabel:'打开',denyLabel:'取消'})
    if(answer)await shell.openExternal(url.href)
  })

  ipcMain.on('workspace:document',(event,name:string,value?:string)=>{
    try{
      if(!allowed(event)||!documents.has(name))throw new Error()
      if(value!==undefined){
        if(typeof value!=='string')throw new Error()
        JSON.parse(value)
        save.run(name,value)
        event.returnValue=true
      }else event.returnValue=read.get(name)?.content??null
    }catch{event.returnValue=false}
  })

  db.exec('CREATE TABLE IF NOT EXISTS folders (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT UNIQUE NOT NULL)')
  const mime:Record<string,string>={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',mp4:'video/mp4',webm:'video/webm',txt:'text/plain',md:'text/markdown',csv:'text/csv'}
  ipcMain.handle('workspace:folders',async(event,type:string,id:number)=>{
    if(!allowed(event))throw new Error('无法访问文件夹')
    if(type==='add'){
      const result=await dialog.showOpenDialog(window,{title:'连接本地文件夹',properties:['openDirectory']})
      if(!result.canceled)db.prepare('INSERT OR IGNORE INTO folders(path) VALUES (?)').run(result.filePaths[0])
    }else if(type==='remove'){
      db.prepare('DELETE FROM folders WHERE id=?').run(id)
    }else if(type==='pick'){
      const folder=db.prepare('SELECT path FROM folders WHERE id=?').get(id)
      if(!folder)throw new Error('文件夹已断开')
      const result=await dialog.showOpenDialog(window,{title:'选择要导入的素材',defaultPath:String(folder.path),properties:['openFile'],filters:[{name:'工作台素材',extensions:Object.keys(mime)}]})
      if(result.canceled)return null
      const file=result.filePaths[0]
      const kind=mime[extname(file).slice(1).toLowerCase()]
      const info=await stat(file)
      if(!kind||!info.isFile()||info.size>(kind.startsWith('text/')?100000:25*1024*1024))throw new Error('文件类型或大小不支持')
      return {name:basename(file),type:kind,bytes:await readFile(file)}
    }else if(type!=='list')throw new Error('操作无效')
    return db.prepare('SELECT id,path FROM folders ORDER BY id DESC').all().map(row=>({id:row.id,name:basename(String(row.path))||row.path,path:row.path}))
  })

  function write(row:Media,migrate=false){
    const {bytes,...meta}=row
    if(!row.id || typeof row.id!=='string' || (bytes && bytes.byteLength>25*1024*1024))
      throw new Error('无效的素材')
    const statement=migrate?insert:put
    const json=JSON.stringify(meta)
    const saved=statement.run(row.id,json,bytes?new Uint8Array(bytes):null,row.trashedAt??null)
    if(migrate && !saved.changes){
      const existing=db.prepare('SELECT metadata,bytes FROM media WHERE id=?').get(row.id)
      if(existing?.metadata!==json)return false
      if(!bytes)return existing.bytes===null
      return existing.bytes instanceof Uint8Array && Buffer.from(bytes).equals(existing.bytes)
    }
    return true
  }
  function prune(){
    // Keep a tombstone for generated tasks so their timeline never resurrects a removed result.
    db.prepare(`UPDATE media SET metadata=json_object('id',id,'expired',1),bytes=NULL,trashed=NULL
      WHERE trashed<=? AND json_extract(metadata,'$.generated')=1`).run(Date.now()-retention)
    db.prepare('DELETE FROM media WHERE trashed<=?').run(Date.now()-retention)
  }
  ipcMain.handle('workspace:media',(event,action:MediaAction)=>{
    if(!allowed(event))throw new Error('Unauthorized')
    if(action.type==='list'){
      prune()
      return all.all().map(record=>{
        const meta=JSON.parse(String(record.metadata))
        if(record.trashed)return {id:meta.id,name:meta.name,kind:meta.kind,generated:meta.generated,trashedAt:record.trashed}
        return meta
      })
    }
    if(action.type==='read'){
      const data=content.get(action.id)?.bytes
      if(data instanceof Uint8Array)return data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength)
      throw new Error('素材不存在')
    }
    if(action.type==='move'){
      const existing=find.get(action.id)
      if(!existing && !action.fallback)return false
      const row:Media=existing?JSON.parse(String(existing.metadata)):action.fallback
      if(row.id!==action.id||row.expired||!!row.trashedAt===action.trash)return false
      if(action.trash){
        if(action.metadata)Object.assign(row,action.metadata)
        row.trashedAt=Date.now()
      }else{
        if(!row.trashedAt||row.trashedAt+retention<=Date.now())return false
        delete row.trashedAt
      }
      if(existing)update.run(JSON.stringify(row),row.trashedAt??null,row.id)
      else write(row)
      return true
    }
    if(action.type==='put'||action.type==='import')return write(action.row,action.type==='import')
  })
  return ()=>{stopWeixin();db.close()}
}
