import {spawn} from 'node:child_process'
import {join,isAbsolute,delimiter} from 'node:path'
import {lstat,realpath} from 'node:fs/promises'

async function gitExecutable(){
  const exe=process.platform==='win32'?'git.exe':'git'
  for(const dir of (process.env.PATH||'').split(delimiter)){
    if(!isAbsolute(dir))continue
    const file=join(dir,exe)
    if(await lstat(file).then(s=>s.isFile()||s.isSymbolicLink(),()=>false))return realpath(file)
  }
  throw Error('未找到 Git')
}

// Never pass a shell command or arbitrary CLI flags supplied by the model.
async function execute(cwd:string,exe:string,args:string[],signal:AbortSignal,input=''){
  signal.throwIfAborted()
  const env:NodeJS.ProcessEnv={ELECTRON_RUN_AS_NODE:'1',GIT_CONFIG_NOSYSTEM:'1',
    GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_OPTIONAL_LOCKS:'0',
    GIT_TERMINAL_PROMPT:'0',GIT_NO_LAZY_FETCH:'1',GIT_LITERAL_PATHSPECS:'1',LC_ALL:'C'}
  for(const k of ['SystemRoot','WINDIR','TEMP','TMP'])if(process.env[k])env[k]=process.env[k]
  return new Promise<{ok:boolean,output:string}>((resolve,reject)=>{
    const proc=spawn(exe,args,{cwd,env,signal,windowsHide:true,shell:false,timeout:12000,killSignal:'SIGKILL'})
    let output='',overflow=false
    for(const stream of [proc.stdout,proc.stderr]){
      stream.setEncoding('utf8')
      stream.on('data',(chunk:string)=>{
        if(overflow)return
        output+=chunk
        if(output.length>12000){overflow=true;output=output.slice(0,12000)+'\n（输出过长，已停止）';proc.kill('SIGKILL')}
      })
    }
    proc.on('error',reject)
    proc.stdin.on('error',()=>{})
    proc.stdin.end(input)
    proc.on('close',code=>resolve({ok:code===0&&!overflow,output:output.trim()||(code===0?'命令成功，无输出':'执行超时或失败')}))
  })
}
export async function projectCommand(root:string,command:string,signal:AbortSignal,file='',source=''){
  if(command==='node --version')return execute(root,process.execPath,['--version'],signal)
  if(command==='node --check'){
    if(!/\.[cm]?js$/i.test(file))throw Error('只支持检查 JavaScript')
    return execute(root,process.execPath,['--check','--input-type='+(file.endsWith('.cjs')?'commonjs':'module'),'-'],signal,source)
  }
  if(!['git --version','gitStatus','gitDiff'].includes(command))throw Error('命令不在允许列表')
  const git=await gitExecutable()
  if(command==='git --version')return execute(root,git,['--version'],signal)
  const meta=join(root,'.git')
  if(!(await lstat(meta)).isDirectory()||await realpath(meta)!==meta)throw Error('请选择 Git 仓库根目录')
  const flags=['--no-pager','-c','core.fsmonitor=false','-c','core.hooksPath=','-c','core.quotePath=false']
  const config=await execute(root,git,[...flags,'config','--local','--no-includes','--name-only','--list'],signal)
  if(!config.ok||/^(filter|include|includeif|core\.worktree|core\.alternaterefscommand|diff\..*\.command|diff\..*\.textconv|extensions\.partialclone|remote\..*\.promisor)\b/im.test(config.output))throw Error('仓库使用外部配置')
  const args=command==='gitStatus'?['status','--porcelain=v1','--ignore-submodules=all','--','.']:
    ['diff','--no-ext-diff','--no-textconv','--ignore-submodules=all','--',file]
  const result=await execute(root,git,[...flags,...args],signal)
  if(result.ok&&result.output==='命令成功，无输出')result.output=command==='gitStatus'?'工作区干净':'此文件没有未暂存的跟踪差异'
  return result
}
