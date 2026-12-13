import { ipcMain, net, safeStorage, type BrowserWindow } from 'electron'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { chatTransport, withConnectFallback } from './chatTransport'
import { discoverModels } from './modelDirectory'
import { probeModel } from './modelProbe'
import type { Action, Catalog, Mode, Profile, ProbeInput, ProbeResult } from '../models'

type Registry = {
  entries: Map<string, Profile & {key?:string,chatRequest?:typeof fetch}>
  publicCatalog: {
    models: Catalog['models']
    defaults: Partial<Record<Mode,string>>
  }
}
type MakeRegistry = (config:{models:Profile[]}, env:Record<string,string>)=>Registry
type Saved = { profile:Profile, secret:string }
type Preferences = { rows:Saved[], defaults:Partial<Record<Mode,string>> }

export async function openProfiles(path:string, base:Registry, makeRegistry:MakeRegistry) {
  const db = new DatabaseSync(path)
  db.exec('CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)')
  const record = db.prepare("SELECT value FROM settings WHERE name='models'").get()
  let state:Preferences = record ? JSON.parse(String(record.value)) : {rows:[],defaults:{}}
  const write = db.prepare("INSERT OR REPLACE INTO settings VALUES ('models', ?)")
  let credentials = new Map<string,string>()
  for (const {profile,secret} of state.rows) {
    if (secret) {
      const decoded = await safeStorage.decryptStringAsync(Buffer.from(secret,'base64'))
      credentials.set(profile.id, decoded.result)
    }
  }

  const cloudFetch=withConnectFallback(fetch,(url,init)=>net.fetch(url as string,{...init,credentials:'omit',redirect:'error'}))
  function transport(profile:Profile){
    const cloud=profile.mode==='chat'&&profile.source==='cloud'&&profile.endpoint.startsWith('https:')
    return chatTransport(profile,cloud?cloudFetch:fetch)??(cloud?cloudFetch:undefined)
  }
  function combine(next:Preferences, keys:Map<string,string>):Registry {
    const personal = makeRegistry({models:next.rows.map(row=>row.profile)}, {})
    const entries = new Map(base.entries)
    for(const [id,row] of entries)entries.set(id,{...row,chatRequest:transport(row)})
    for (const [id,row] of personal.entries) {
      if (entries.has(id)) throw new Error('Duplicate ID')
      entries.set(id,{...row,key:keys.get(id),chatRequest:transport(row)})
    }
    const models = [...base.publicCatalog.models,...personal.publicCatalog.models]
    const defaults = {...base.publicCatalog.defaults}
    for (const item of models) {
      if (!defaults[item.mode] || next.defaults[item.mode]===item.id) defaults[item.mode]=item.id
    }
    return {entries,publicCatalog:{models,defaults}}
  }

  const registry = combine(state,credentials)
  function list(error?:string):Catalog {
    const {models,defaults} = registry.publicCatalog
    return {error,models:models.map(row=>{
      const personal=state.rows.find(item=>item.profile.id===row.id)?.profile
      return {...row,personal,hasKey:credentials.has(row.id),isDefault:defaults[row.mode]===row.id}
    })}
  }

  async function update(action:Action) {
    if (action.type==='list') return list()
    const next=structuredClone(state)
    const keys=new Map(credentials)
    if (action.type==='save') {
      const input=action.profile
      const old=next.rows.find(row=>row.profile.id===input.id)
      if (input.id && !old) return list('配置已变更，请重新打开设置。')
      const id=old?.profile.id ?? 'personal-'+randomUUID()
      const profile:Profile={
        id,mode:input.mode,source:input.source,protocol:input.protocol,
        label:input.label.trim(),provider:input.provider.trim(),
        endpoint:input.endpoint.trim(),model:input.model.trim()
      }
      if (profile.protocol==='forge-txt2img') profile.forgeHires=!!input.forgeHires
      if (old && old.profile.mode!==profile.mode) return list('请为其他类型新增模型。')
      try {
        makeRegistry({models:[profile]}, {})
        const url=new URL(profile.endpoint)
        if (profile.source==='local' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname))
          return list('本地服务请使用 localhost 或回环地址。')
        profile.endpoint=url.href
      } catch { return list('请检查模型与完整接口地址，云端服务需要 HTTPS，地址中不能含密钥或查询参数。') }
      const password=action.password.trim()
      let secret=old?.secret || ''
      if (password && action.clear) return list('请先取消清除密钥，再输入新密钥。')
      if (password) {
        if (!await safeStorage.isAsyncEncryptionAvailable()) return list('系统密钥保护不可用，未保存。')
        secret=(await safeStorage.encryptStringAsync(password)).toString('base64')
        keys.set(id,password)
      } else if (action.clear) {
        secret=''
        keys.delete(id)
      } else if (secret && old?.profile.endpoint!==profile.endpoint) {
        return list('接口地址已改变，请重新填写密钥或选择清除。')
      }
      if (old) Object.assign(old,{profile,secret})
      else next.rows.push({profile,secret})
      if (action.useDefault) next.defaults[profile.mode]=id
    } else {
      const item=registry.publicCatalog.models.find(row=>row.id===action.id)
      if (!item) return list('模型不存在。')
      if (action.type==='default') next.defaults[item.mode]=item.id
      else if (action.type==='remove' && next.rows.some(row=>row.profile.id===item.id)) {
        next.rows=next.rows.filter(row=>row.profile.id!==item.id)
        keys.delete(item.id)
        if (next.defaults[item.mode]===item.id) delete next.defaults[item.mode]
      } else return list('只能移除个人模型。')
    }
    const merged=combine(next,keys)
    write.run(JSON.stringify(next))
    state=next
    credentials=keys
    Object.assign(registry,merged)
    return list()
  }
  function bind(window:BrowserWindow) {
    ipcMain.handle('models:test',async(event,input:ProbeInput):Promise<ProbeResult>=>{
      const fail=(message:string):ProbeResult=>({state:'error',message})
      if(event.senderFrame!==window.webContents.mainFrame||event.senderFrame.url!=='deskflow://app/')throw Error('Unauthorized')
      try{
        if('id' in input){
          const entry=registry.entries.get(input.id)
          if(!entry||!registry.publicCatalog.models.some(m=>m.id===input.id))return fail('配置已变更，请刷新列表。')
          return await probeModel(entry,entry.chatRequest)
        }
        const {profile:p,clear}=input
        const password=input.password.trim()
        const old=state.rows.find(row=>row.profile.id===p.id)
        if(p.id&&(!old||old.profile.mode!==p.mode))return fail('配置已变更，请重新打开编辑页。')
        const candidate:Profile={id:p.id||'draft',mode:p.mode,label:p.label.trim(),provider:p.provider.trim(),
          protocol:p.protocol,source:p.source,model:input.discover?'directory':p.model.trim(),endpoint:p.endpoint.trim()}
        const profile=makeRegistry({models:[candidate]},{}).entries.get(candidate.id)!
        const url=new URL(profile.endpoint)
        if(profile.source==='local'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname))return fail('本机服务请使用回环地址。')
        if(password&&clear)return fail('输入新密钥前请取消清除选项。')
        if(!password&&!clear&&old?.secret&&old.profile.endpoint!==url.href)return fail('接口地址已改变，请重新填写密钥或选择清除。')
        const key=clear?undefined:password||credentials.get(p.id)
        if(input.discover)return await discoverModels({...profile,key})
        return await probeModel({...profile,key},transport(profile))
      }catch{return fail('请检查模型 ID、协议和完整接口地址，云端需要 HTTPS。')}
    })
    let busy=false
    ipcMain.handle('models:action',async (event,action:Action)=>{
      if (event.senderFrame!==window.webContents.mainFrame || event.senderFrame.url!=='deskflow://app/')
        throw new Error('Unauthorized')
      if (busy) return list('正在保存，请稍后重试。')
      busy=true
      try { return await update(action) }
      catch { return list('保存失败，请检查本地存储与加密服务。') }
      finally { busy=false }
    })
  }
  return {registry,bind,close:()=>db.close()}
}
