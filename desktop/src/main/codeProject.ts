import type { DatabaseSync } from 'node:sqlite'
import { projectFolders, folderIdentity } from './projectFolders'
import type { Ask } from './approvals'
import { BrowserWindow, dialog, shell } from 'electron'
import { Worker } from 'node:worker_threads'
import { join, basename, parse } from 'node:path'
import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { projectCommand } from './projectCommands'
import { previewPage } from './projectPreview'
import { searchCode,createDirectory,moveSource,codePath, sourceChunk, snapshot, listSources, draft, commit } from './codeFiles'

export function trial(source:string,signal:AbortSignal){
  return new Promise<string>((resolve)=>{
    const worker=new Worker(join(__dirname,'sandbox.js'),{workerData:source,resourceLimits:{maxOldGenerationSizeMb:64}})
    const timer=setTimeout(()=>finish('试跑超时，已终止。'),3500)
    const stop=()=>finish('已取消')
    function finish(text:string){
      clearTimeout(timer)
      signal.removeEventListener('abort',stop)
      void worker.terminate()
      resolve(text)
    }
    signal.addEventListener('abort',stop,{once:true})
    worker.once('message',finish)
    worker.once('error',()=>finish('沙盒启动失败'))
  })
}
type Request={readBudget?:number,conversation?:string,type:string,tool:string,args:Record<string,unknown>,version?:number,runId?:string}
export function codeProject(parent:BrowserWindow,ask:Ask,flags:()=>{autoReadCode:boolean,autoCode:boolean,fullCode:boolean},db:DatabaseSync){
  const folders=projectFolders(db)
  let identity=''
  let root='',version=0,lastRun=''
  const reads=new Map<string,string>(),tickets=new Map<string,string>()
  const info=()=>({name:basename(root),version,autoReadCode:flags().autoReadCode,fullCode:flags().fullCode,autoCode:flags().autoCode})
  function reset(path='',stamp=''){root=path;identity=stamp;version++;reads.clear();tickets.clear();return info()}
  parent.webContents.on('did-start-navigation',(details)=>{if(details.isMainFrame&&!details.isSameDocument)reset()})
  return async(a:Request,controller:AbortController,autoApprove:(newFile?:boolean)=>boolean=()=>false)=>{
    const {signal}=controller
    if(a.runId?.startsWith('wx-'))return {error:'微信任务不能访问代码项目。'}
    if(a.type==='projectInfo')return info()
    const id=a.conversation
    if(a.type==='projectClose'){
      if(id)folders.forget(id)
      return reset()
    }
    if(a.type==='projectBind'){
      if(!root||!id||version!==a.version)return {error:'项目已切换'}
      folders.save(id,root,identity)
      return {saved:true}
    }
    if(a.type==='projectRestore'){
      const empty=reset()
      if(!id)return empty
      try{
        const saved=await folders.restore(id)
        if(version!==empty.version)return {cancelled:true}
        return saved?reset(saved.path,saved.identity):empty
      }catch{return {error:'原项目目录不可用或已变化，请重新选择项目。'}}
    }
    if(a.type==='projectPick'){
      const start=version
      const answer=await dialog.showOpenDialog(parent,{title:'选择代码项目 · 本机记住此对话的目录，可点 × 解除',properties:['openDirectory']})
      if(answer.canceled)return {cancelled:true}
      const path=await realpath(answer.filePaths[0])
      if(path===parse(path).root||path.startsWith('\\\\'))return {error:'请选择本机项目子文件夹。'}
      const stamp=await folderIdentity(path)
      if(start!==version)return {cancelled:true}
      if(id)folders.save(id,path,stamp)
      return reset(path,stamp)
    }
    const base=root
    if(base&&await folderIdentity(base)!==identity)return {error:'项目目录已变化，请重新选择。'}
    if(a.type==='projectReveal'){
      const file=tickets.get(String(a.args.ticket))
      if(!file)return {error:'项目已关闭'}
      shell.showItemInFolder((await snapshot(base,file)).target)
      return {}
    }
    const valid=()=>base&&version===a.version&&!signal.aborted
    if(!valid()||!a.runId)return {cancelled:true}
    if(lastRun!==a.runId){reads.clear();lastRun=a.runId}
    const file=a.args.file as string
    const tool=a.tool
    const extra:Record<string,string>={
      searchCode:'搜索项目源码',createDirectory:'创建目录',moveFile:'移动文件',deleteFile:'移入系统回收站',
      gitStatus:'查看 Git 状态',gitDiff:'查看未暂存差异',runCommand:'运行受限命令',runTests:'运行 JavaScript 沙盒测试',
      previewPage:'打开静态预览',screenshot:'截取静态页面'
    }
    if(Object.hasOwn(extra,tool)){
      const dest=String(a.args.destination??'')
      const query=String(a.args.query??'')
      const cmd=String(a.args.command??'')
      const requiresFile=!['searchCode','gitStatus','createDirectory'].includes(tool)&&(tool!=='runCommand'||cmd==='node --check')
      if(requiresFile)codePath(file)
      if(tool==='moveFile')codePath(dest)
      if(tool==='createDirectory')codePath(file+'/check.js')
      if(tool==='runCommand'&&!['node --check','node --version','git --version'].includes(cmd))return {failed:true,retryable:true,output:'只允许 node --check、node --version 或 git --version'}
      if((tool==='screenshot'||tool==='previewPage')&&!/\.html$/i.test(file))return {failed:true,retryable:true,output:'需要 HTML 源文件'}
      if(tool==='runTests'&&!/\.js$/i.test(file))return {failed:true,retryable:true,output:'请选择独立的 .js 测试文件'}
      const mutate=['createDirectory','moveFile','deleteFile'].includes(tool)
      const before=mutate&&requiresFile?await snapshot(base,file):null
      if(before&&before.text===null)return {failed:true,output:'源文件不存在'}
      const detail=[base,tool==='searchCode'?'搜索 '+query:tool==='runCommand'?cmd:'',requiresFile||tool==='createDirectory'?file:'',
        tool==='moveFile'?'→ '+dest:'',mutate?'操作将改变项目内容。':'文字结果将发送给当前模型，注意敏感内容。'].filter(Boolean).join('\n')
      if(!await ask({message:'允许'+extra[tool]+'？',detail,signal})||!valid())return {cancelled:true}
      if(await folderIdentity(base)!==identity||!valid())return {cancelled:true}
      try{
        if(tool==='searchCode')return {output:JSON.stringify(await searchCode(base,query,signal))}
        if(tool==='createDirectory'){
          await createDirectory(base,file,signal)
          return {output:'已创建目录 '+file,changed:true}
        }
        if(tool==='moveFile'||tool==='deleteFile'){
          if(before?.text==null)throw Error()
          if(tool==='moveFile')await moveSource(base,file,dest,before.text,signal)
          else{
            const latest=await snapshot(base,file)
            if(latest.text!==before.text||!valid())throw Error()
            await shell.trashItem(latest.target)
          }
          reads.delete(file)
          return {changed:true,output:tool==='moveFile'?'已移动 '+file+' → '+dest:'已移入系统回收站 '+file}
        }
        const source=requiresFile?(await snapshot(base,file)).text:''
        if(source===null||!valid())throw Error()
        if(tool==='previewPage'||tool==='screenshot')return await previewPage(parent,source,tool==='screenshot',signal)
        if(tool==='runTests'){
          const output=await trial(source,signal)
          const failed=/^(运行失败|试跑超时|已取消)/.test(output)
          return {failed,retryable:failed,output:(failed?'沙盒执行异常：':'脚本执行结束，未自动判断断言覆盖率。\n')+output}
        }
        const result=await projectCommand(base,tool==='runCommand'?cmd:tool,signal,file,source)
        return {failed:!result.ok,retryable:!result.ok,output:result.output.replaceAll(base,'.')}
      }catch{
        if(!valid())return {cancelled:true}
        return {failed:true,retryable:!mutate,output:extra[tool]+'未完成，请检查目录、文件状态、命令或权限。'}
      }
    }
    const list=a.tool==='codeList'
    if(!list)codePath(file)
    if(list||a.tool==='codeRead'){
      const answer=autoApprove()||await ask({message:list?'允许列出项目源码文件名？':'允许读取源码？',
        detail:(list?base:join(base,file))+'\n\n'+(list?'最多 80 个相对路径':'最多 48000 字符的源码')+'将发给当前对话模型，请确认没有密钥等敏感内容。',
        signal})
      if(!valid()||!answer)return {cancelled:true}
      if(list)return {output:JSON.stringify(await listSources(base,String(a.args.query||''),signal))}
      const {text}=await snapshot(base,file)
      if(text===null)return {failed:true,output:'文件不存在'}
      const chunk=sourceChunk(text,a.args.offset,a.readBudget)
      if(chunk.offset>0&&reads.has(file)&&reads.get(file)!==text){
        return {failed:true,output:'续读时文件已变化，请重新读取后再修改。'}
      }
      reads.set(file,text)
      return {output:JSON.stringify({file,...chunk})}
    }
    if(a.tool!=='codeEdit')return {error:'不支持此操作'}
    const saved=await snapshot(base,file,reads.has(file)).catch(()=>null)
    if(!saved)return {failed:true,retryable:true,output:'请确认路径正确，已有文件需先经批准读取。'}
    if(saved.text!==null&&reads.get(file)!==saved.text)return {failed:true,retryable:true,output:'已有文件需要先读取，或文件已变化。'}
    let patch:ReturnType<typeof draft>
    try{patch=draft(saved.text,a.args.text,a.args.before,a.args.edits)}
    catch(error){
      return {failed:true,retryable:true,output:error instanceof Error?error.message:"修改片段无效，请重新生成。"}
    }
    const progress=(label:string)=>{if(valid())parent.webContents.send('code:progress',{id:a.runId,label})}
    if(!valid())return {cancelled:true}
    const count=Array.isArray(a.args.edits)?a.args.edits.length:1
    const batch=count>1?' · '+count+' 处修改':''
    const auto=autoApprove(saved.text===null)
    if(!auto){
      progress('等待写入审批 · '+file+'  +'+patch.adds+' −'+patch.removes)
      const approved=await ask({
        message:'允许写入代码？'+batch+'  +'+patch.adds+' −'+patch.removes,
        detail:saved.target,signal,changes:patch.changes,
        preview:file.toLowerCase().endsWith('.js')?s=>trial(patch.next,s):undefined
      })
      if(!approved){
        progress('未批准 · 本次更改未写入')
        return {cancelled:true}
      }
    }
    if(!valid())return {cancelled:true}
    progress((auto?'自动写入':'已批准')+' · 正在检查文件版本并写入')
    try{await commit(base,file,saved.text,patch.next,signal)}
    catch{return {error:'未能完成写入，请检查文件是否变动或被占用。'}}
    reads.delete(file)
    const ticket=randomUUID()
    tickets.set(ticket,file)
    const verified=await snapshot(base,file).then(current=>current.text===patch.next,()=>false)
    const output='已写入 '+file+batch+'  +'+patch.adds+' −'+patch.removes+(verified?' · 已回读核对':' · 回读未能确认，停止后续修改')
    progress(output)
    return {created:file,ticket,output,verified,count}
  }
}
