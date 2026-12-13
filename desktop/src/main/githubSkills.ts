import {createHash} from 'node:crypto'

export function githubSource(value:unknown){
  if(typeof value!=='string'||value.length>1000||!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(?:\/[^?#\\\s]*)?$/i.test(value))throw Error('请提供公开 GitHub 仓库、目录或 SKILL.md 链接')
  const [owner,repo,kind,ref,...path]=value.replace(/\/$/,'').slice(19).split('/').map(decodeURIComponent)
  if([owner,repo,ref,...path].some(p=>p!==undefined&&(!p||p==='.'||p==='..'||/[\\/\x00-\x1f]/.test(p))))throw Error('GitHub 路径无效')
  if(!/^[\w-]/.test(owner)||!/[\w-]/.test(repo.replace(/\.git$/,'')))throw Error('GitHub 仓库无效')
  if(kind&&(!['tree','blob'].includes(kind)||!ref))throw Error('请使用 GitHub 的 tree 或 blob 链接')
  if(kind==='blob'&&path.pop()?.toLowerCase()!=='skill.md')throw Error('请选择 SKILL.md')
  return {owner,repo:repo.replace(/\.git$/,''),ref:ref||'HEAD',prefix:path.length?path.join('/')+'/':''}
}

export async function downloadSkill(source:ReturnType<typeof githubSource>,signal:AbortSignal){
  const {owner,repo,ref,prefix}=source
  const timeout=AbortSignal.any([signal,AbortSignal.timeout(60000)])
  async function get(path:string,max:number,raw=false){
    const response=await fetch('https://api.github.com/repos/'+owner+'/'+repo+'/git/'+path,{
      headers:{Accept:raw?'application/vnd.github.raw+json':'application/vnd.github+json','User-Agent':'Deskflow-Skills'},
      redirect:'error',signal:timeout})
    if(!response.ok||!response.body)throw Error('GitHub HTTP '+response.status)
    const reader=response.body.getReader(),chunks:Uint8Array[]=[]
    let size=0
    for(;;){
      const {value,done}=await reader.read()
      if(done)break
      size+=value.length
      if(size>max){await reader.cancel();throw Error('GitHub 响应过大')}
      chunks.push(value)
    }
    return Buffer.concat(chunks)
  }
  type Entry={path:string,mode:string,type:string,size:number,sha:string}
  const tree=JSON.parse((await get('trees/'+encodeURIComponent(ref)+'?recursive=1',8*1024*1024)).toString())
  if(tree.truncated||!Array.isArray(tree.tree))throw Error('仓库目录不完整，请使用本地安装')
  const entries:Entry[]=tree.tree.filter((e:Entry)=>e.type==='blob'&&e.path.startsWith(prefix))
  if(!entries.some(e=>e.path===prefix+'SKILL.md')){
    const choices=entries.filter(e=>e.path.endsWith('/SKILL.md')).slice(0,30).map(e=>e.path)
    return {failed:true,output:choices.length?'请选择具体技能目录，尚未安装：'+JSON.stringify(choices):'该目录没有 SKILL.md'}
  }
  const selected=entries.filter(e=>{
    const p=e.path.slice(prefix.length)
    return p==='SKILL.md'||/^(scripts|references|assets)\//.test(p)&&!p.split('/').some(part=>part.startsWith('.'))
  })
  if(selected.length>48||selected.reduce((n,e)=>n+e.size,0)>16*1024*1024)throw Error('在线安装最多 48 个文件，共 16 MB，请使用本地安装')
  const files=[]
  for(const e of selected){
    if(!/^100(644|755)$/.test(e.mode)||!/^[a-f0-9]{40}$/.test(e.sha)||!Number.isSafeInteger(e.size)||e.size<0)throw Error('不支持符号链接或异常文件')
    const bytes=await get('blobs/'+e.sha,e.size,true)
    if(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')!==e.sha)throw Error('文件校验失败')
    files.push({path:e.path.slice(prefix.length),bytes})
  }
  return {files,revision:String(tree.sha)}
}
