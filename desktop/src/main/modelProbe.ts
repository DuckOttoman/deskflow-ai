import type { Profile, ProbeResult } from '../models'

export async function probeModel(entry:Profile & {key?:string},request=fetch):Promise<ProbeResult>{
  const start=performance.now()
  const done=(state:ProbeResult['state'],message:string):ProbeResult=>({state,message,ms:Math.round(performance.now()-start)})
  const fail=(message:string)=>done('error',message)
  const chat=entry.mode==='chat',forge=entry.protocol==='forge-txt2img'
  const headers:Record<string,string>={Accept:'application/json'}
  if(entry.key)headers.Authorization='Bearer '+entry.key
  if(chat)headers['Content-Type']='application/json'
  const signal=AbortSignal.timeout(30000)
  try{
    const result=await request(forge?new URL('options',entry.endpoint).href:entry.endpoint,{
      method:chat?'POST':forge?'GET':'HEAD',headers,signal,redirect:'manual',
      body:chat?JSON.stringify({model:entry.model,stream:false,max_tokens:64,messages:[{role:'user',content:'只回复 OK'}]}):undefined
    })
    const status=result.status
    if(!result.ok){
      await result.body?.cancel()
      if(entry.protocol.endsWith('-cli'))return fail(status===503?'未找到可运行的官方 CLI，请检查安装和 PATH。':'CLI 未返回正文，请检查版本、登录状态和模型权限。')
      if(status===401||status===403)return fail('鉴权失败，请检查密钥和模型权限。')
      if(status===404)return fail('未找到接口或模型，请核对完整路径和模型 ID。')
      if(status===429)return fail('请求受限，请检查额度或稍后重试。')
      if(status===405||status===501)return done('limited','服务已响应，但不支持这种检测方式，尚未验证生成能力。')
      if(status>=300&&status<400)return fail('接口返回重定向，请直接填写最终地址。')
      return fail(status===400||status===422?'请求被拒绝，请核对模型 ID 和接口协议。':'服务请求失败（HTTP '+status+'）。')
    }
    if(!chat&&!forge)return done('limited','接口已响应，尚未验证密钥、模型权限或生成能力。')
    const data=await result.json()
    if(data?.error)return fail('服务返回错误，请检查模型 ID、权限和额度。')
    if(forge){
      if(typeof data?.sd_model_checkpoint!=='string')return fail('未读到当前模型，请检查 Forge API 是否已启用。')
      return done('limited','已读取 Forge 模型配置，未执行生图。')
    }
    const content=data?.choices?.[0]?.message?.content??data?.answer
    if(typeof content!=='string'||!content.trim())return done('limited','已连接，但短测试没有收到回复正文。')
    return done('ok','已收到对话模型的有效回复。')
  }catch(e){
    if(signal.aborted)return fail('30 秒内没有收到响应，请检查网络或模型加载状态。')
    if(e instanceof SyntaxError)return fail('响应格式异常，请确认填写的是 API 地址。')
    return fail(entry.source==='local'?'无法连接本机服务，请检查端口和服务状态。':'无法连接服务，请检查网络和接口地址。')
  }
}
