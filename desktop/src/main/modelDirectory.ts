import type { Profile, ProbeResult } from '../models'

type Entry=Profile & {key?:string}
function directoryURL(entry:Entry){
  const url=new URL(entry.endpoint)
  if(url.username||url.password||url.search||url.hash||!['http:','https:'].includes(url.protocol))return
  const runtime=/^bedrock-runtime\.([a-z0-9-]+)\.amazonaws\.com(\.cn)?$/.exec(url.hostname)
  if(runtime&&url.protocol==='https:'&&!url.port){
    url.hostname=url.hostname.replace('bedrock-runtime.','bedrock.')
    url.pathname='/foundation-models'
    url.searchParams.set('byOutputModality','TEXT')
    return url
  }
  const path=url.pathname.replace(/\/+$/,'')
  if(/^dashscope(?:-[a-z]+)?\.aliyuncs\.com$/.test(url.hostname)&&path.startsWith('/api/v1/')){
    url.pathname='/compatible-mode/v1/models'
  }else if(/\.maas\.aliyuncs\.com$/.test(url.hostname)){
    url.pathname='/api/v1/models'
  }else if(entry.protocol==='bedrock-converse'){
    url.pathname='/foundation-models'
  }else{
    const base=path.replace(/\/(?:chat\/completions|images\/generations|videos\/generations|contents\/generations\/tasks|responses|messages)$/i,'')
    if(base===path&&!/\/v\d+(?:beta)?$/i.test(path))return
    url.pathname=base+'/models'
  }
  return url
}

export async function discoverModels(entry:Entry,request=fetch):Promise<ProbeResult>{
  const signal=AbortSignal.timeout(15000)
  const fail=(message:string):ProbeResult=>({state:'error',message})
  const url=directoryURL(entry)
  if(!url)return fail('此接口无法自动定位模型目录，请手动填写模型 ID。')
  const headers:Record<string,string>={Accept:'application/json'}
  const claude=url.hostname==='api.anthropic.com'
  if(claude)headers['anthropic-version']='2023-06-01'
  if(entry.key){
    if(claude)headers['x-api-key']=entry.key
    else if(entry.protocol==='azure-openai')headers['api-key']=entry.key
    else headers.Authorization='Bearer '+entry.key
  }
  const ids=new Set<string>()
  try{
    for(let page=0;page<20;page++){
      const response=await request(url.href,{method:'GET',headers,redirect:'manual',signal})
      if(!response.ok){
        await response.body?.cancel()
        if([401,403].includes(response.status))return fail('没有读取目录的权限，请检查密钥或手动填写模型 ID。')
        if(response.status===429)return fail('查询过于频繁，请稍后重试。')
        return fail('无法获取模型目录（HTTP '+response.status+'），可手动填写模型 ID。')
      }
      const data=await response.json()
      const rows=[data?.data,data?.models,data?.modelSummaries,data?.value,data?.data?.models,data?.output?.models,data].find(Array.isArray)
      if(!rows)return fail('接口未返回可识别的模型列表，请手动填写模型 ID。')
      const before=ids.size
      for(const row of rows){
        const id=typeof row==='string'?row:row?.id??row?.modelId??row?.model_id??row?.model??row?.name
        if(typeof id!=='string'||!id.trim()||id.length>512||/[\x00-\x1f\x7f]/.test(id)||entry.key&&id.includes(entry.key))continue
        ids.add(url.hostname==='generativelanguage.googleapis.com'?id.trim().replace(/^models\//,''):id.trim())
      }
      if(!data.has_more||!data.last_id||ids.size===before)break
      url.searchParams.set(claude?'after_id':'after',String(data.last_id))
    }
    if(!ids.size)return fail('没有找到模型，请检查权限或手动填写模型 ID。')
    const message=entry.protocol==='azure-openai'?'目录返回的是模型 ID，若部署名称不同，请改为实际部署名称。':'选择后可测试实际可用性。'
    return {state:'limited',ids:[...ids],message}
  }catch{
    return fail(signal.aborted?'读取目录超时，请重试或手动填写。':'无法读取模型列表，请检查接口地址或手动填写。')
  }
}
