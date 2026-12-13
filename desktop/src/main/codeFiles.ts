import { lstat, realpath, open, opendir, rename, unlink, writeFile, mkdir, link } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { diffLines } from 'diff'

const formats=/\.(py|js|ts|jsx|tsx|mjs|cjs|html|css|vue|java|c|cc|cpp|h|hpp|cs|rs|go|sql|kt|swift|lua|rb|php)$/i
const excluded=/^(?:[. ]|node_modules$|vendor$|dist$|out$|build$|venv$|__pycache__$|(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:[. ]|$))|[. ]$|[\\:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/i
const valid=(name:string)=>name.length>0&&name.length<=150&&!excluded.test(name)
export function codePath(name:unknown):string[]{
  if(typeof name!=='string'||!formats.test(name))throw Error('请选择支持的源代码文件。')
  const parts=name.split('/')
  if(parts.length>12||!parts.every(valid))throw Error('路径必须位于所选项目内，不能包含隐藏目录或上级目录。')
  return parts
}
async function checkDir(path:string){
  if(!(await lstat(path)).isDirectory()||await realpath(path)!==path)throw Error('目录已变化或包含链接。')
}
export async function listSources(root:string,query:string,signal:AbortSignal,limit=80){
  const queue=[''],names:string[]=[]
  let visited=0
  while(queue.length&&names.length<limit){
    const prefix=queue.shift()!
    const path=join(root,prefix)
    await checkDir(path)
    for await(const item of await opendir(path)){
      signal.throwIfAborted()
      if(++visited>4000)return names
      if(!valid(item.name)||item.isSymbolicLink())continue
      const name=prefix+item.name
      if(item.isDirectory()&&name.split('/').length<12)queue.push(name+'/')
      if(item.isFile()&&formats.test(name)&&name.toLowerCase().includes(query.toLowerCase()))names.push(name)
      if(names.length===limit)break
    }
  }
  return names
}
export async function snapshot(root:string,name:string,allowExisting=true){
  const parts=codePath(name)
  await checkDir(root)
  let path=root
  for(const segment of parts.slice(0,-1)){
    path=join(path,segment)
    await checkDir(path)
  }
  const target=join(path,parts.at(-1)!)
  const info=await lstat(target).catch(e=>{if(e.code!=='ENOENT')throw e})
  if(!info)return {target,text:null,mode:0o600}
  if(!allowExisting)throw Error('需要先批准读取已有文件。')
  if(!info.isFile()||info.nlink!==1||info.size>128*1024||await realpath(target)!==target)throw Error('只能访问项目内不超过 128 KB 的普通源文件。')
  const f=await open(target,'r')
  try{
    const current=await f.stat()
    if(current.ino!==info.ino||current.dev!==info.dev||current.nlink!==1||current.size!==info.size)throw Error('文件状态已改变。')
    const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await f.readFile())
    if(text.includes('\0'))throw Error('不支持二进制文件。')
    return {target,text,mode:info.mode}
  }finally{await f.close()}
}
export function draft(original:string|null,text:unknown,before:unknown,edits?:unknown){
  const eol=original?.includes('\r\n')?'\r\n':'\n'
  const normalize=(s:string)=>s.replace(/\r?\n/g,eol)
  const batch=edits!==undefined
  if(batch&&(original===null||text!==undefined||before!==undefined||!Array.isArray(edits)||!edits.length||edits.length>12))
    throw Error('批量修改仅适用于已有文件，请单独传入 1 至 12 个 edits 片段。')
  const parts:unknown[]=Array.isArray(edits)?edits:[{before,text}]
  let size=0
  const ranges=parts.map((item,index)=>{
    const {before,text}=(item??{}) as {before?:unknown,text?:unknown}
    if(typeof text!=='string'||(size+=text.length)>24000||/[\0\u202a-\u202e\u2066-\u2069]/.test(text))throw Error('请提交合计 24000 字符内的源代码。')
    const replacement=normalize(text)
    if(original===null){
      if(before)throw Error('找不到要修改的原文件。')
      return {start:0,end:0,replacement}
    }
    if(typeof before!=='string'||!before)throw Error('修改已有文件必须指定唯一的原文片段 before。')
    const needle=normalize(before)
    const start=original.indexOf(needle)
    if(start<0||start!==original.lastIndexOf(needle))throw Error('第 '+(index+1)+' 段原文未找到或不唯一，请提供更多上下文。')
    return {start,end:start+needle.length,replacement}
  }).sort((a,b)=>b.start-a.start)
  // Resolve every match against the same snapshot, then splice from right to left.
  let next=original??'',boundary=next.length
  for(const {start,end,replacement} of ranges){
    if(end>boundary)throw Error('修改片段重叠，请合并后再提交。')
    next=next.slice(0,start)+replacement+next.slice(end)
    boundary=start
  }
  if(!next.trim()||next===original||Buffer.byteLength(next)>131072)throw Error('没有可应用的更改或文件过大。')
  const changes=diffLines(original??'',next,{timeout:300})
  if(!changes)throw Error('差异过大，请分段修改。')
  let adds=0,removes=0
  for(const change of changes){
    if(change.added)adds+=change.count
    if(change.removed)removes+=change.count
  }
  return {next,changes,adds,removes}
}
export async function commit(root:string,file:string,original:string|null,next:string,signal:AbortSignal){
  const saved=await snapshot(root,file,original!==null)
  if(saved.text!==original)throw Error('审批期间文件已改变，本次修改未写入。')
  signal.throwIfAborted()
  if(original===null){
    await writeFile(saved.target,next,{flag:'wx',mode:0o600})
    return
  }
  const temp=join(dirname(saved.target),'.deskflow-'+randomUUID()+'.tmp')
  await writeFile(temp,next,{flag:'wx',mode:saved.mode})
  try{
    if((await snapshot(root,file)).text!==original)throw Error('文件已变化，修改已取消。')
    signal.throwIfAborted()
    await rename(temp,saved.target)
  }finally{await unlink(temp).catch(()=>{})}
}

// Reserve space for JSON escaping and tool metadata in the planner's 64k message.
export function sourceChunk(text:string,start:unknown=0,budget=52000){
  const offset=Number(start)
  if(!Number.isSafeInteger(offset)||offset<0||offset>text.length)throw new Error('读取位置超出源码范围')
  let end=Math.min(text.length,offset+48000)
  const encodedLimit=Number.isSafeInteger(budget)?Math.max(512,Math.min(52000,budget)):52000
  while(JSON.stringify(text.slice(offset,end)).length>encodedLimit){
    end=offset+Math.floor((end-offset)*0.85)
  }
  if(end<text.length&&end>offset&&/[\uD800-\uDBFF]/.test(text[end-1]))end--
  return {offset,length:text.length,text:text.slice(offset,end),nextOffset:end<text.length?end:null,complete:end===text.length}
}

export async function searchCode(root:string,query:string,signal:AbortSignal){
  if(!query.trim()||query.length>160||/[\r\n]/.test(query))throw Error('请输入单行搜索词')
  const files=await listSources(root,'',signal,500)
  const hits:{file:string,line:number,excerpt:string}[]=[]
  let scanned=0,skipped=0
  for(const file of files){
    signal.throwIfAborted()
    const source=await snapshot(root,file).catch(()=>null)
    if(source?.text==null){skipped++;continue}
    scanned++
    const lines=source.text.split(/\r?\n/)
    for(let i=0;i<lines.length;i++){
      const start=lines[i].indexOf(query)
      if(start===-1)continue
      hits.push({file,line:i+1,excerpt:lines[i].slice(Math.max(0,start-48),start+160)})
      if(hits.length>=30)return {hits,scanned,skipped,limited:true}
    }
  }
  return {hits,scanned,skipped,limited:files.length===500}
}
export async function createDirectory(root:string,folder:string,signal:AbortSignal){
  const parts=codePath(folder+'/check.js').slice(0,-1)
  let parent=root
  for(const part of parts.slice(0,-1)){
    parent=join(parent,part)
    await checkDir(parent)
  }
  await checkDir(parent)
  signal.throwIfAborted()
  await mkdir(join(parent,parts.at(-1)!))
}
export async function moveSource(root:string,file:string,destination:string,previous:string,signal:AbortSignal){
  const next=await snapshot(root,destination,false)
  const source=await snapshot(root,file)
  if(source.text!==previous)throw Error('文件已变化')
  signal.throwIfAborted()
  // link is exclusive even if a destination appeared after approval. Never overwrite.
  await link(source.target,next.target)
  try{await unlink(source.target)}
  catch{throw Error('源文件未移除，请检查两个路径')}
}
