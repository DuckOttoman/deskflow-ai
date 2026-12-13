import { spawn } from 'node:child_process'
import { mkdtemp, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Profile } from '../models'

type Message={role:string,content:string}
type Body={messages:Message[],model:string,max_tokens:number,stream:boolean}
const completion=(content:string,truncated=false)=>Response.json({choices:[{message:{content},finish_reason:truncated?'length':'stop'}]})

export function cliArgs(protocol:string,model:string){
  if(!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,149}$/.test(model))throw Error('Invalid model')
  const option=model==='default'?[]:['--model='+model]
  if(protocol==='codex-cli')return ['exec','--ephemeral','--skip-git-repo-check','--ignore-user-config','--ignore-rules',
    '--sandbox','read-only','--disable','shell_tool','--disable','multi_agent','--disable','js_repl','-c','web_search="disabled"',...option,'-']
  if(protocol==='copilot-cli')return ['--silent','--no-auto-update','--no-ask-user','--available-tools=','--deny-tool=*',...option]
  throw Error('Invalid subscription')
}

async function subscription(protocol:string,body:Body,signal:AbortSignal){
  const command=protocol==='codex-cli'?'codex':'copilot'
  const args=cliArgs(protocol,body.model)
  const cwd=await mkdtemp(join(tmpdir(),'deskflow-chat-'))
  try{
    signal.throwIfAborted()
    return await new Promise<Response>(resolve=>{
      const env:NodeJS.ProcessEnv={}
      for(const name of ['PATH','USERPROFILE','HOME','SystemRoot','APPDATA','LOCALAPPDATA','TEMP','TMP','CODEX_HOME','LANG','HTTPS_PROXY','HTTP_PROXY','NO_PROXY']){
        if(process.env[name])env[name]=process.env[name]
      }
      const child=spawn(command,args,{cwd,env,windowsHide:true,shell:false,signal,stdio:['pipe','pipe','ignore']})
      let output=''
      child.on('error',()=>resolve(new Response(null,{status:503})))
      child.stdin.on('error',()=>{})
      child.stdout.setEncoding('utf8')
      child.stdout.on('data',chunk=>{
        output+=chunk
        if(output.length>2000000)child.kill()
      })
      child.once('close',code=>resolve(code===0&&output.trim()?completion(output.trim()):new Response(null,{status:424})))
      child.stdin.end('仅作为纯文本对话模型，按以下 JSON 对话记录回复最后一条请求，不访问文件、工具或网络，仅输出回复正文。\n'+JSON.stringify(body.messages))
    })
  }finally{await rmdir(cwd).catch(()=>{})}
}

export function chatTransport(entry:Profile,request=fetch):typeof fetch|undefined{
  const protocol=entry.protocol
  if(!['azure-openai','openai-v1','bedrock-converse','codex-cli','copilot-cli'].includes(protocol))return
  return async(url,init)=>{
    const body=JSON.parse(String(init?.body)) as Body
    const headers=new Headers(init?.headers)
    if(protocol.endsWith('-cli'))return subscription(protocol,body,init?.signal??AbortSignal.timeout(300000))
    if(protocol==='bedrock-converse'){
      const system=body.messages.filter(m=>m.role==='system').map(m=>({text:m.content}))
      const messages=body.messages.filter(m=>m.role!=='system').map(m=>({role:m.role,content:[{text:m.content}]}))
      const endpoint=new URL('/model/'+encodeURIComponent(entry.model)+'/converse',entry.endpoint)
      headers.set('Accept','application/json')
      const response=await request(endpoint,{...init,headers,body:JSON.stringify({messages,...(system.length?{system}:{}),inferenceConfig:{maxTokens:body.max_tokens}})})
      if(!response.ok)return response
      const result=await response.json()
      const text=result.output?.message?.content?.map((c:{text?:string})=>c.text||'').join('')
      return text?completion(text,result.stopReason==='max_tokens'):new Response(null,{status:502})
    }
    if(protocol==='azure-openai'){
      const key=headers.get('Authorization')?.replace(/^Bearer /i,'')
      if(key)headers.set('api-key',key)
      headers.delete('Authorization')
    }
    const {max_tokens,...rest}=body
    return request(url,{...init,headers,body:JSON.stringify({...rest,max_completion_tokens:max_tokens})})
  }
}

export function withConnectFallback(primary:typeof fetch,secondary:typeof fetch):typeof fetch{
  return async(url,init)=>{
    try{return await primary(url,init)}
    catch(error){
      // Only retry a failed connection, never a partially sent request or a response error.
      const code=(error as {cause?:{code?:string}})?.cause?.code
      if(code!=='UND_ERR_CONNECT_TIMEOUT'||init?.signal?.aborted||
         typeof url!=='string'||!url.startsWith('https://')||typeof init?.body!=='string')throw error
      return secondary(url,init)
    }
  }
}
