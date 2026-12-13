import { bindPrivatePortals } from './privatePortals'
import { githubSource, downloadSkill } from './githubSkills'
import { toolPermissions } from './permissions'
import { codeProject, trial } from './codeProject'
import { computerTools } from './computer'
import { approvals, type Ask } from './approvals'
import { ipcMain, safeStorage, type BrowserWindow } from 'electron'
import type { DatabaseSync } from 'node:sqlite'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

type Request = {agentId?:string,runId?:string,version?:number,scope:string,value:boolean,type:'portalQuery'|'githubSkill'|'skillFile'|'codeMode'|'approval'|'code'|'projectPick'|'projectBind'|'projectRestore'|'projectInfo'|'projectClose'|'projectReveal'|'permissionState'|'setPermission'|'reveal'|'computerInfo'|'chooseRoot'|'forgetRoot'|'showRoot'|'toggleReader'|'computer'|'stop'|'search'|'list'|'add'|'tools'|'call'|'remove',query:string,id:number,name:string,url:string,token:string,tool:string,args:Record<string,unknown>}
function endpoint(value:string){
  const url=new URL(value)
  const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname)
  if((url.protocol!=='https:'&&!(local&&url.protocol==='http:'))||url.username||url.password||url.search||url.hash)throw Error()
  return url
}

async function withServer<T>(url:URL,token:string,run:(c:Client)=>Promise<T>,signal?:AbortSignal){
  const client=new Client({name:'deskflow',version:'2.0.0-alpha.1'})
  const transport=new StreamableHTTPClientTransport(url,{
    requestInit:{redirect:'error',headers:token?{Authorization:'Bearer '+token}:{}},
    fetch:(input,init)=>fetch(input,{...init,redirect:'error',signal:AbortSignal.any([AbortSignal.timeout(45000),...(signal?[signal]:[]),...(init?.signal?[init.signal]:[])])})
  })
  try{
    await client.connect(transport,{timeout:12000})
    return await run(client)
  }finally{
    if(transport.sessionId)await transport.terminateSession().catch(()=>{})
    await client.close().catch(()=>{})
  }
}

async function discover(client:Client){
  const tools=[]
  let cursor:string|undefined
  for(let page=0;page<20;page++){
    const response=await client.listTools({cursor},{timeout:12000})
    for(const t of response.tools)tools.push({name:t.name,description:t.description?.slice(0,1200),schema:t.inputSchema})
    cursor=response.nextCursor
    if(!cursor)return tools
  }
  throw Error()
}

async function webSearch(ask:Ask,query:string,signal:AbortSignal,remote=false){
  const text=query.trim()
  if(!text||text.length>1000)return {error:'请输入 1 至 1000 个字符的搜索词。'}
  const url=new URL('https://mcp.exa.ai/mcp')
  const approval=await ask({
    message:(remote?'微信远程任务 · ':'')+'将以下文字发送给 Exa 搜索？',
    detail:url.href+'\n\n'+text,signal
  })
  if(!approval)return {cancelled:true}
  signal?.throwIfAborted()
  const results=await withServer(url,'',async client=>{
    const response=await client.callTool({name:'web_search_exa',arguments:{query:text,numResults:5}},undefined,{timeout:35000})
    if(response.isError||!Array.isArray(response.content))throw Error()
    const rows:{title:string,url:string,snippet:string}[]=[]
    for(const part of response.content){
      if(part.type!=='text'||typeof part.text!=='string')continue
      for(const entry of part.text.split(/(?=^Title: )/m)){
        const match=entry.match(/^Title: (.*?)\r?\nURL: (https?:\/\/\S+)\s*([\s\S]*)$/)
        if(!match)continue
        let link:URL
        try{link=new URL(match[2])}catch{continue}
        if(link.username||link.password||link.href.length>2048||rows.some(row=>row.url===link.href))continue
        rows.push({title:match[1].slice(0,180)||link.hostname,url:link.href,snippet:match[3].replace(/^(Author|Published): N\/A\s*|^Highlights:\s*/gm,'').trim().slice(0,1600)})
        if(rows.length===5)return rows
      }
    }
    return rows
  },signal)
  return results.length?{results}:{error:'未找到可引用的网页，试试其他关键词。'}
}

export function bindConnectors(window:BrowserWindow,db:DatabaseSync,approvalQueue:ReturnType<typeof approvals>){
  db.exec('CREATE TABLE IF NOT EXISTS connectors(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,url TEXT UNIQUE NOT NULL,secret TEXT NOT NULL)')
  const list=()=>db.prepare('SELECT id,name,url FROM connectors ORDER BY id DESC').all()
  const permissions=toolPermissions(db)
  const portalQuery=bindPrivatePortals(window,approvalQueue.ask,permissions.flags)
  const computer=computerTools(window,approvalQueue.ask)
  const project=codeProject(window,approvalQueue.ask,permissions.flags,db)
  const pending=new Map<string,AbortController>()
  ipcMain.handle('workspace:connectors',async(event,a:Request)=>{
    if(event.senderFrame!==window.webContents.mainFrame||event.senderFrame?.url!=='deskflow://app/')throw Error()
    if(a.type==='approval'){
      approvalQueue.respond(a.token,a.tool)
      return {}
    }
    if(a.type==='permissionState')return permissions.snapshot()
    if(a.type==='codeMode')return permissions.codeMode(a.scope)
    if(a.type==='setPermission')return permissions.change(a.scope,a.value)
    if(a.type==='projectInfo'){
      const reader=await computer({type:'computerInfo',args:{},tool:''},new AbortController().signal)
      return {...await project(a,new AbortController()),flags:permissions.flags(),
        browser:reader&&'browser' in reader&&reader.browser,readerVersion:reader&&'version' in reader?reader.version:undefined}
    }
    if(a.type==='computerInfo')return {...await computer(a,new AbortController().signal),flags:permissions.flags()}
    if(a.type==='stop'){
      if(a.runId)pending.get(a.runId)?.abort()
      return {cancelled:true}
    }
    const controller=new AbortController()
    const {signal}=controller
    if(a.runId)pending.set(a.runId,controller)
    const execute=async(auto:(newFile?:boolean)=>boolean)=>{
      if(a.type==='portalQuery'){
        if(!a.runId||a.runId.startsWith('wx-'))return {error:'仅限本机对话'}
        return portalQuery(a.args,signal)
      }
      if(a.type==='githubSkill'){
        if(!a.runId||a.runId.startsWith('wx-'))return {error:'仅限本机智能体'}
        try{
          const source=githubSource(a.url)
          if(!await approvalQueue.ask({message:'允许从公开 GitHub 下载技能并预览？',detail:a.url+'\n仅下载所选目录的 SKILL.md、scripts、references 和 assets，安装需再次确认。',signal}))return {cancelled:true}
          return await downloadSkill(source,signal)
        }catch(error){return {failed:true,output:'未安装：'+(error instanceof Error?error.message:'下载失败')}}
      }
      if(a.type==='skillFile'){
        const {pack,file,source,input,next}=a.args
        const run=a.tool==='skillRun'
        if(!a.runId||a.runId.startsWith('wx-')||(!run&&a.tool!=='skillRead')||
          typeof pack!=='string'||typeof file!=='string'||typeof source!=='string'||typeof input!=='string'||
          input.length>8000||source.length>(run?65536:3600)||run&&!/^scripts\/.*\.js$/i.test(file))return {error:'技能参数无效'}
        const latest=()=>{
          const doc=db.prepare("SELECT content FROM documents WHERE name='deskflow-ui-v1'").get()
          const skills=doc&&JSON.parse(String(doc.content)).preferences?.installedSkills
          return skills?.find((s:{enabled:boolean,pack:string,files:{path:string}[]})=>s.enabled&&s.pack===pack&&s.files?.some(f=>f.path===file))
        }
        const skill=latest()
        if(!skill)return {error:'技能已停用或更新'}
        const ok=await approvalQueue.ask({message:run?'允许在 QuickJS 沙盒中运行技能脚本？':'允许发送技能文件片段给模型？',
          detail:[skill.name+' / '+file,run?'无网络及文件访问。输出将发送给模型。\n输入：'+input:'',source].join('\n'),signal})
        if(!ok||!latest())return {cancelled:true}
        signal.throwIfAborted()
        if(!run)return {output:source+(typeof next==='number'?'\nnextOffset: '+next:'')}
        const output=await trial('const skillInput='+JSON.stringify(input)+';\n'+source,signal)
        return {output,failed:/^(运行失败|试跑超时|沙盒启动失败)/.test(output)}
      }
      if(['code','projectPick','projectBind','projectRestore','projectClose','projectReveal'].includes(a.type))return await project(a,controller,auto)
      if(['reveal','chooseRoot','forgetRoot','showRoot','toggleReader','computer'].includes(a.type))return await computer(a,signal,auto)
      if(a.type==='search')return await webSearch(approvalQueue.ask,a.query,signal,a.runId?.startsWith("wx-"))
      if(a.type==='list')return {rows:list()}
      if(a.type==='remove'){
        db.prepare('DELETE FROM connectors WHERE id=?').run(a.id)
        return {rows:list()}
      }
      if(a.type==='add'){
        const name=a.name.trim(),token=a.token.trim()
        if(!name||name.length>60||token.length>4096||a.url.length>2048)return {error:'请检查名称、地址和令牌长度。'}
        let url:URL
        try{url=endpoint(a.url)}catch{return {error:'请使用 HTTPS 或本机 HTTP 地址，不要在地址中包含凭据、查询参数或片段。'}}
        if(db.prepare('SELECT id FROM connectors WHERE url=?').get(url.href))return {error:'此服务已添加。'}
        if(token&&!await safeStorage.isAsyncEncryptionAvailable())return {error:'系统密钥保护不可用。'}
        const secret=token?(await safeStorage.encryptStringAsync(token)).toString('base64'):''
        const tools=await withServer(url,token,discover,signal)
        signal.throwIfAborted()
        const saved=db.prepare('INSERT INTO connectors(name,url,secret) VALUES(?,?,?)').run(name,url.href,secret)
        return {rows:list(),id:Number(saved.lastInsertRowid),tools}
      }
      const row=db.prepare('SELECT * FROM connectors WHERE id=?').get(a.id)
      if(!row)return {error:'连接器已移除。'}
      const url=endpoint(String(row.url))
      const token=row.secret?(await safeStorage.decryptStringAsync(Buffer.from(String(row.secret),'base64'))).result:''
      if(a.type==='tools')return {id:a.id,tools:await withServer(url,token,discover,signal)}
      if(a.type!=='call'||!a.args||typeof a.args!=='object'||Array.isArray(a.args)||typeof a.tool!=='string')throw Error()
      const args=JSON.stringify(a.args,null,2)
      if(args.length>8000)return {error:'参数过长，请缩短后重试。'}
      const answer=await approvalQueue.ask({message:(a.runId?.startsWith('wx-')?'微信远程任务 · ':'')+'允许执行工具 '+a.tool+'？',detail:[url.href,args,...(a.runId?[a.runId.startsWith('wx-')?'执行结果会发送给模型，回答会回传微信。':'执行结果会发送给对话模型。']:[])].join('\n'),signal})
      if(!answer)return {cancelled:true}
      signal.throwIfAborted()
      return await withServer(url,token,async client=>{
        const result=await client.callTool({name:a.tool,arguments:a.args},undefined,{timeout:40000})
        const output=JSON.stringify(result.structuredContent??result.content??result,null,2)
        return {failed:!!result.isError,output:output.length>50000?output.slice(0,50000)+'…（已截断）':output}
      },signal)
    }
    try{
      return await permissions.guard(a,controller,execute)
    }catch{
      if(signal.aborted)return {cancelled:true}
      if(a.type==='code'||a.type.startsWith('project'))return {error:'项目访问失败，请检查源码路径、文件大小和替换片段是否唯一。'}
      if(a.type==='computer')return {error:'无法执行本机工具，请检查参数和授权。'}
      if(a.type==='search')return {error:'Exa 搜索暂时不可用，请检查网络或稍后重试。'}
      return {error:a.type==='call'?'未收到有效结果，请检查服务端执行状态后再决定是否重试。':'连接失败，请检查服务地址、令牌及 Streamable HTTP 支持。'}
    }finally{
      if(a.runId)pending.delete(a.runId)
    }
  })
}
