import type { Ask } from './approvals'
import { ipcMain, safeStorage, type BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import type { DatabaseSync } from 'node:sqlite'
import QRCode from 'qrcode'
import { ILink, acceptText, type Binding } from './ilink'

type Command={type:string,pin?:string,tools?:boolean,id?:string,text?:string}
export function bindWeixin(window:BrowserWindow,db:DatabaseSync,ask:Ask){
  const web=window.webContents
  const client=new ILink()
  db.exec('CREATE TABLE IF NOT EXISTS weixin_binding(id INTEGER PRIMARY KEY CHECK(id=1), data BLOB NOT NULL)')
  const get=db.prepare('SELECT data FROM weixin_binding WHERE id=1')
  const put=db.prepare('INSERT OR REPLACE INTO weixin_binding VALUES(1,?)')
  let bound=!!get.get(),online=false,tools=false,qrImage='',phase=bound?'paused':'idle',note=''
  let session=new AbortController()
  let qr:Awaited<ReturnType<ILink['qr']>>|undefined
  let expires=0
  let pending:{id:string,finish:(text:string)=>void}|undefined
  const snapshot=()=>({bound,online,tools,qrImage,phase,note,busy:!!pending})
  function update(status:string,message=''){
    phase=status;note=message
    if(!web.isDestroyed())web.send('wx:state',snapshot())
  }
  function halt(){
    session.abort()
    if(pending&&!web.isDestroyed())web.send('wx:task',{stop:pending.id})
    pending?.finish('')
    pending=undefined;online=false;tools=false;qr=undefined;qrImage=''
    session=new AbortController()
  }
  function pause(){
    halt()
    update(bound?'paused':'idle')
  }
  async function persist(account:Binding,signal:AbortSignal){
    if(!await safeStorage.isAsyncEncryptionAvailable())throw Error('storage')
    const bytes=await safeStorage.encryptStringAsync(JSON.stringify(account))
    signal.throwIfAborted()
    put.run(bytes)
    bound=true
  }
  function failed(signal:AbortSignal,error:unknown){
    if(signal.aborted)return
    const reason=error instanceof Error?error.message:''
    halt()
    update('error',reason==='expired'?'登录已失效，请移除本机绑定后重新扫码。':
      reason==='owner'?'微信未返回绑定人身份，已停止接入。':
      reason==='storage'?'系统凭据保护不可用，无法保存绑定。':'连接失败，请检查网络或微信 ClawBot 是否可用。')
  }
  async function login(signal:AbortSignal,pin?:string){
    if(!qr){
      const ticket=await client.qr(signal)
      const image=await QRCode.toDataURL(ticket.content,{width:260,margin:4})
      signal.throwIfAborted()
      qr=ticket;qrImage=image;expires=Date.now()+180000
      update('scan')
    }
    const current=qr
    while(Date.now()<expires){
      signal.throwIfAborted()
      const data=await client.poll(current,signal,pin)
      signal.throwIfAborted()
      pin=undefined
      if(data.binding){
        await persist(data.binding,signal)
        signal.throwIfAborted()
        pause()
        return
      }
      if(data.status==='need_verifycode'||data.status==='confirmed_but_need_verifycode'){
        qrImage='';update('pin');return
      }
      if(data.status==='scaned'||data.status==='scaned_but_redirect')update('confirm')
      else if(data.status!=='wait'){
        halt()
        update('error',data.status==='binded_redirect'?'该微信已绑定其他服务，请在微信内确认绑定状态。':
          data.status==='verify_code_blocked'?'微信验证暂时受限，请稍后再试。':'二维码已失效，请重新获取。')
        return
      }
      await wait(1000,undefined,{signal})
    }
    halt();update('error','二维码已过期，请重新获取。')
  }
  async function task(account:Binding,text:string,signal:AbortSignal){
    signal.throwIfAborted()
    const id=randomUUID()
    try{
      return await new Promise<string>(resolve=>{
        pending={id,finish:resolve}
        update('online','正在处理微信私信…')
        web.send('wx:task',{id,text,thread:account.thread,tools})
      })
    }finally{if(pending?.id===id)pending=undefined}
  }
  async function listen(account:Binding,signal:AbortSignal){
    const since=Date.now()
    online=true;update('online','正在等待新私信')
    let retries=0
    while(!signal.aborted){
      let packet
      try{packet=await client.updates(account,signal)}
      catch(e){
        signal.throwIfAborted()
        if(e instanceof Error&&e.message==='expired')throw e
        update('reconnecting','网络异常，正在重连…')
        await wait(Math.min(30000,2000*2**retries++),undefined,{signal})
        continue
      }
      signal.throwIfAborted()
      if(retries){retries=0;update('online','已重新连接')}
      for(const msg of packet.msgs||[]){
        signal.throwIfAborted()
        const input=acceptText(account,msg,since)
        if(!input)continue
        // Commit the id before dispatch so reconnecting cannot repeat a computer action.
        await persist(account,signal)
        const answer=await task(account,input.text,signal)
        signal.throwIfAborted()
        if(!answer){update('online','本次任务未完成，请查看客户端。');continue}
        try{
          await client.reply(account,input.context,answer,signal)
          signal.throwIfAborted()
          update('online','上次回复已发送 · '+new Date().toLocaleTimeString())
        }catch(e){
          signal.throwIfAborted()
          if(e instanceof Error&&e.message==='expired')throw e
          update('online','回复发送失败，未自动重发。请查看本地记录。')
        }
      }
      if(packet.get_updates_buf&&account.cursor!==packet.get_updates_buf){
        account.cursor=packet.get_updates_buf
        await persist(account,signal)
      }
      await wait(500,undefined,{signal})
    }
  }
  ipcMain.handle('wx:command',async(event,a:Command)=>{
    if(event.senderFrame!==web.mainFrame||event.senderFrame?.url!=='deskflow://app/')throw Error()
    if(a.type==='state')return snapshot()
    if(a.type==='answer'){
      if(pending&&pending.id===a.id&&typeof a.text==='string')pending.finish(a.text)
      return null
    }
    if(a.type==='pause'){pause();return snapshot()}
    if(a.type==='remove'){
      halt();db.exec('DELETE FROM weixin_binding');bound=false;update('idle')
      return snapshot()
    }
    if(a.type==='login'&&!bound){
      halt();update('loading')
      const signal=session.signal
      void login(signal).catch(e=>failed(signal,e))
    }else if(a.type==='pin'&&phase==='pin'&&a.pin&&/^\d{4,10}$/.test(a.pin)){
      update('loading')
      const signal=session.signal
      void login(signal,a.pin).catch(e=>failed(signal,e))
    }else if(a.type==='start'&&bound&&!online&&phase!=='loading'){
      const signal=session.signal
      update('loading')
      try{
        const saved=get.get()
        const value=await safeStorage.decryptStringAsync(Buffer.from(saved!.data as Uint8Array))
        signal.throwIfAborted()
        const account:Binding=JSON.parse(value.result)
        const result=await ask({message:'允许 Deskflow 自动回复你绑定的微信账号？',
          detail:'绑定标识：'+account.owner.slice(0,3)+'…'+account.owner.slice(-4)+'\n新文字私信将保存在本机并发送给默认对话模型，可能产生费用。'+(a.tools?'已选择远程工具，每次执行仍需在本机确认，结果可能随回答回传微信。':'仅文字对话，不调用工具。'),
          signal,allowLabel:'开启本次连接',denyLabel:'取消'})
        signal.throwIfAborted()
        if(!result){pause();return snapshot()}
        tools=a.tools===true
        void listen(account,signal).catch(e=>failed(signal,e))
      }catch(e){failed(signal,e)}
    }
    return snapshot()
  })
  web.on('did-start-navigation',(_e,_url,inPlace,main)=>{if(main&&!inPlace)pause()})
  web.on('render-process-gone',pause)
  window.once('closed',halt)
  return halt
}
