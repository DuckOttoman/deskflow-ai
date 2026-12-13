import { BrowserWindow, dialog, session, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import { lstat, open, opendir, realpath, writeFile } from 'node:fs/promises'
import { extname, join, parse } from 'node:path'
import { excel, officeText, word } from './office'

const supported=/\.(txt|md|csv|docx|xlsx)$/i
function valid(name:string){
  return typeof name==='string'&&name.length<=160&&supported.test(name)&&
    !/^[. ]|[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]|^(con|prn|aux|nul|com[0-9]|lpt[0-9])\s*\./i.test(name)
}
function pageUrl(value:unknown){
  const url=new URL(String(value))
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.href.length>2048)throw Error()
  return url
}

async function pageText(parent:BrowserWindow,url:URL,signal:AbortSignal){
  const isolated=session.fromPartition('reader-'+randomUUID())
  isolated.setPermissionRequestHandler((_w,_p,allow)=>allow(false))
  isolated.setPermissionCheckHandler(()=>false)
  isolated.on('will-download',event=>event.preventDefault())
  isolated.webRequest.onBeforeRequest((info,done)=>{
    const allowed=info.resourceType==='mainFrame'&&info.url.split('#')[0]===url.href.split('#')[0]
    done({cancel:!allowed})
  })
  const reader=new BrowserWindow({parent,width:980,height:720,title:'网页阅读',autoHideMenuBar:true,
    webPreferences:{session:isolated,javascript:false,sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,disableDialogs:true}})
  const web=reader.webContents
  web.setWindowOpenHandler(()=>({action:'deny'}))
  web.on('will-navigate',e=>e.preventDefault())
  web.on('will-redirect',e=>e.preventDefault())
  const stop=()=>{if(!reader.isDestroyed())reader.destroy()}
  signal.addEventListener('abort',stop,{once:true})
  const timer=setTimeout(stop,20000)
  try{
    await reader.loadURL(url.href)
    signal.throwIfAborted()
    const content=await web.executeJavaScriptInIsolatedWorld(101,[{code:
      '({title:document.title.slice(0,180),text:(document.querySelector("article,main")||document.body).innerText.trim().slice(0,3400),links:Array.from(document.links).filter(a=>/^https?:/.test(a.href)&&a.innerText.trim()).slice(0,5).map(a=>[a.innerText.slice(0,60),a.href.slice(0,300)])})'
    }])
    if(!content.text)throw Error()
    return {output:JSON.stringify(content),source:{title:content.title||url.hostname,url:url.href}}
  }finally{
    clearTimeout(timer);signal.removeEventListener('abort',stop);stop()
  }
}

type Action={runId?:string,type:string,tool:string,args:Record<string,unknown>,version?:number}
import type { Ask } from './approvals'
export function computerTools(parent:BrowserWindow,ask:Ask){
  let root='',browser=false,version=0
  const outputs=new Map<string,string>()
  const info=()=>({root,browser,version})
  return async (a:Action,signal:AbortSignal,autoApprove:()=>boolean=()=>false)=>{
    if(a.type==='computerInfo')return info()
    if(a.type==='chooseRoot'){
      const pick=await dialog.showOpenDialog(parent,{title:'授权本次启动期间使用的工作目录',properties:['openDirectory']})
      if(!pick.canceled){
        const path=await realpath(pick.filePaths[0])
        if(parse(path).root===path||path.startsWith('\\\\'))return {error:'请选择本机的具体工作文件夹。'}
        outputs.clear();root=path;version++
      }
      return info()
    }
    if(a.type==='forgetRoot'){outputs.clear();root='';version++;return info()}
    if(a.type==='toggleReader'){browser=!browser;version++;return info()}
    if(a.type==='reveal'){
      const target=outputs.get(String(a.args?.ticket))
      if(!root||!target||await realpath(root)!==root||await realpath(target).catch(()=>'')!==target)return {error:'文件已移动或授权已结束，请在原工作目录中查找。'}
      shell.showItemInFolder(target)
      return {}
    }
    if(a.type==='showRoot'&&root){await shell.openPath(root);return info()}
    if(a.type!=='computer'||a.version!==version)return {error:'工作目录或浏览器权限已改变，请重新提交任务。'}
    const {tool,args}=a
    const file=args?.file as string
    const path=root
    const titles:Record<string,string>={files:'查找文件',read:'读取文件',write:'创建新文件',page:'读取网页'}
    if(!Object.hasOwn(titles,tool)||!args||JSON.stringify(args).length>6000)throw Error()
    const url=tool==='page'&&browser?pageUrl(args.url):null
    if(tool==='page'?!url:!path||tool!=='files'&&!valid(file))return {failed:true,output:'工具未授权或文件名不支持。只允许工作目录中的单个文件名。'}
    const detail=[url?.href||path,JSON.stringify(args,null,2),a.runId?.startsWith('wx-')?'微信远程任务。工具结果将发送给模型，回答会回传微信。':'工具结果会发送给当前对话模型。'].join('\n\n')
    const approval=autoApprove()||await ask({message:(a.runId?.startsWith('wx-')?'微信远程任务 · ':'')+'允许'+titles[tool]+'？',detail,signal})
    if(!approval)return {cancelled:true}
    signal.throwIfAborted()
    if(version!==a.version)return {cancelled:true}
    try{
      if(url)return await pageText(parent,url,signal)
      if(await realpath(path)!==path)throw Error()
      if(tool==='files'){
        const names:string[]=[]
        const query=String(args.query??'').toLowerCase()
        for await(const entry of await opendir(path)){
          signal.throwIfAborted()
          if(entry.isFile()&&valid(entry.name)&&entry.name.toLowerCase().includes(query))names.push(entry.name)
          if(names.length===50)break
        }
        return {output:JSON.stringify(names)}
      }
      const target=join(path,file),ext=extname(file).toLowerCase()
      if(tool==='read'){
        const stat=await lstat(target)
        if(!stat.isFile()||stat.nlink!==1||stat.size>4*1024*1024||await realpath(target)!==target)throw Error()
        const handle=await open(target,'r')
        try{
          const current=await handle.stat()
          if(current.ino!==stat.ino||current.dev!==stat.dev||current.nlink!==1||current.size!==stat.size)throw Error()
          const bytes=await handle.readFile({signal})
          const text=['.docx','.xlsx'].includes(ext)?officeText(bytes,ext==='.docx'):bytes.toString('utf8')
          const offset=Number(args.offset??0)
          if(!Number.isSafeInteger(offset)||offset<0)throw Error()
          return {output:text.slice(offset,offset+3600)+(text.length>offset+3600?'\n后续读取 offset='+String(offset+3600):'')}
        }finally{await handle.close()}
      }
      const text=args.text
      if(ext!=='.xlsx'&&(typeof text!=='string'||!text.trim()))return {failed:true,output:'缺少正文 text'}
      const data=ext==='.xlsx'?excel(args.rows):ext==='.docx'?word(String(text)):String(text)
      signal.throwIfAborted()
      await writeFile(target,data,{flag:'wx'})
      const ticket=randomUUID()
      if(a.version===version)outputs.set(ticket,target)
      return {output:'已在工作目录创建 '+file,created:file,ticket}
    }catch(error){
      if((error as NodeJS.ErrnoException).code==='EEXIST')return {failed:true,output:'文件已存在，未覆盖。'}
      return {failed:true,output:url?'无法读取网页。请使用无需登录或跳转的静态正文链接。':'文件操作失败。请检查文件名、格式、大小、权限及内容。'}
    }
  }
}
