import { createHash, randomBytes, randomUUID } from 'node:crypto'

const origin='https://ilinkai.weixin.qq.com'
export type Binding={host:string,token:string,owner:string,bot:string,cursor:string,seen:string[],thread:string}
type Incoming={message_id?:string,client_id?:string,from_user_id?:string,to_user_id?:string,group_id?:string,message_type?:number,message_state?:number,create_time_ms?:number,context_token?:string,item_list?:{type:number,text_item?:{text:string}}[]}
type Packet={ret?:number,errcode?:number,qrcode?:string,qrcode_img_content?:string,status?:string,redirect_host?:string,bot_token?:string,ilink_user_id?:string,ilink_bot_id?:string,baseurl?:string,get_updates_buf?:string,msgs?:Incoming[]}

export function trustedOrigin(value=origin){
  const url=new URL(value.includes('://')?value:'https://'+value)
  if(url.protocol!=='https:'||!url.hostname.endsWith('.weixin.qq.com')||url.port||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('host')
  return url.origin
}

export class ILink {
  constructor(request:typeof fetch=globalThis.fetch){this.request=request}
  private request:typeof fetch
  private async api(host:string,route:string,signal:AbortSignal,body?:unknown,token?:string):Promise<Packet>{
    const headers:Record<string,string>={'iLink-App-Id':'bot','iLink-App-ClientVersion':'196608'}
    if(body){
      headers['Content-Type']='application/json'
      headers.AuthorizationType='ilink_bot_token'
      headers['X-WECHAT-UIN']=Buffer.from(String(randomBytes(4).readUInt32BE())).toString('base64')
    }
    if(token)headers.Authorization='Bearer '+token
    const reply=await this.request(trustedOrigin(host)+'/ilink/bot/'+route,{
      method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,redirect:'error',
      signal:AbortSignal.any([signal,AbortSignal.timeout(40000)])
    })
    if(reply.status===401||reply.status===403)throw Error('expired')
    if(!reply.ok)throw Error('network')
    const text=await reply.text()
    if(!text&&route==='sendmessage')return {}
    const packet:Packet=JSON.parse(text.replace(/("message_id"\s*:\s*)(\d+)(?=\s*[,}])/g,'$1"$2"'))
    if(packet.ret===-14||packet.errcode===-14)throw Error('expired')
    if(packet.ret||packet.errcode)throw Error('service')
    return packet
  }
  async qr(signal:AbortSignal){
    const packet=await this.api(origin,'get_bot_qrcode?bot_type=3',signal,{local_token_list:[]})
    if(!packet.qrcode||!packet.qrcode_img_content)throw Error('qr')
    return {id:packet.qrcode,content:packet.qrcode_img_content,host:origin}
  }
  async poll(qr:{id:string,host:string},signal:AbortSignal,pin?:string){
    const params=new URLSearchParams({qrcode:qr.id})
    if(pin)params.set('verify_code',pin)
    const data=await this.api(qr.host,'get_qrcode_status?'+params,signal)
    if(data.status==='scaned_but_redirect'&&data.redirect_host)qr.host=trustedOrigin(data.redirect_host)
    if(data.status==='confirmed'){
      const {bot_token:token,ilink_bot_id:bot,ilink_user_id:owner}=data
      if(!bot||!token||!owner)throw Error('owner')
      const binding:Binding={token,bot,owner,host:trustedOrigin(data.baseurl||qr.host),cursor:'',seen:[],thread:randomUUID()}
      return {status:'confirmed',binding}
    }
    return {status:data.status}
  }
  async updates(account:Binding,signal:AbortSignal){
    return this.api(account.host,'getupdates',signal,{get_updates_buf:account.cursor,base_info:this.base()},account.token)
  }
  private base(){return {channel_version:'3.0.0',bot_agent:'Deskflow/2.0.0'}}
  async reply(account:Binding,context:string,text:string,signal:AbortSignal){
    const chars=Array.from(text.trim())
    if(!chars.length)throw Error('empty')
    const parts=Math.min(5,Math.ceil(chars.length/900))
    for(let i=0;i<parts;i++){
      signal.throwIfAborted()
      const chunk=(parts>1?'['+(i+1)+'/'+parts+']\n':'')+chars.slice(i*900,(i+1)*900).join('')+
        (i===4&&chars.length>4500?'\n…完整回复请在电脑端查看。':'')
      await this.api(account.host,'sendmessage',signal,{base_info:this.base(),msg:{
        from_user_id:'',to_user_id:account.owner,client_id:'deskflow-'+randomUUID(),message_type:2,message_state:2,
        item_list:[{type:1,text_item:{text:chunk}}],context_token:context
      }},account.token)
    }
  }
}

export function acceptText(account:Binding,msg:Incoming,since:number){
  if(msg.message_type!==1||msg.group_id||msg.from_user_id!==account.owner||!msg.context_token||
     (msg.to_user_id&&msg.to_user_id!==account.bot)||(msg.message_state!=null&&msg.message_state!==2))return
  if(!Number.isFinite(msg.create_time_ms)||Number(msg.create_time_ms)<since-3000)return
  if(msg.item_list?.length!==1||msg.item_list[0].type!==1)return
  const text=msg.item_list[0].text_item?.text
  if(typeof text!=='string'||!text.trim()||text.length>16000)return
  const id=msg.message_id||msg.client_id
  if(!id)return
  const key=createHash('sha256').update(String(id)).digest('hex')
  if(account.seen.includes(key))return
  account.seen=[...account.seen.slice(-255),key]
  return {text:text.trim(),context:msg.context_token}
}
