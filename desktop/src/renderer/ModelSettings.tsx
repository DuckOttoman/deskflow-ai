import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { motion, MotionConfig } from 'motion/react'
import { Activity, Cable, KeyRound, LoaderCircle, ChevronLeft, Plus, Cloud, Monitor, Pencil, Trash2, Check, X, Search, MessageSquare, Image, Video } from 'lucide-react'
import { modes, type Action, type Catalog, type Mode, type Profile, type ProbeInput, type ProbeResult } from '../models'
import './models.css'

declare function applyManagedCatalog(data:unknown):void

import { chatProviders, help, type Template } from '../providers'
declare function providerLogo(name:string):string
const templates:Record<Mode,Template[]> = {
  chat:chatProviders,
  image:[
    ['OpenAI 兼容','openai-image','OpenAI','https://api.openai.com/v1/images/generations'],
    ['SD Forge','forge-txt2img','Forge','http://127.0.0.1:7860/sdapi/v1/txt2img','active-checkpoint'],
    ['Anima','forge-txt2img','Forge Neo','http://127.0.0.1:7861/sdapi/v1/txt2img','active-checkpoint'],
    ['Seedream','ark-seedream','火山方舟','https://ark.cn-beijing.volces.com/api/v3/images/generations'],
    ['通义万相','dashscope-wan-image','阿里云',''],
    ['Muse Image','meta-muse-image','Meta',''],
    ['自定义 JSON','media-json','本地服务','http://127.0.0.1:8780/generate/image']
  ],
  video:[
    ['Seedance','ark-seedance','火山方舟','https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks'],
    ['通义万相 · 文生视频','dashscope-wan-t2v','阿里云',''],
    ['通义万相 · 图生视频','dashscope-wan-i2v','阿里云',''],
    ['自定义 JSON','media-json','本地服务','http://127.0.0.1:8780/generate/video']
  ]
}
function fromTemplate(mode:Mode,index=0):Profile {
  const [label,protocol,provider,endpoint,model='']=templates[mode][index]
  return {id:'',mode,label,provider,protocol,endpoint,model,
    source:endpoint.startsWith('http:')?'local':'cloud',forgeHires:provider==='Forge'}
}

const glyphs={chat:MessageSquare,image:Image,video:Video}
function ModelSettings(){
  const [catalog,setCatalog]=useState<Catalog>({models:[]})
  const [mode,setMode]=useState<Mode>('chat')
  const [draft,setDraft]=useState<Profile>()
  const [choosing,setChoosing]=useState(false)
  const [vendorQuery,setVendorQuery]=useState('')
  const cli=draft?.protocol.endsWith('-cli')
  const [remove,setRemove]=useState('')
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  const [query,setQuery]=useState('')
  const rows=catalog.models.filter(row=>row.mode===mode)
  const filtered=rows.filter(row=>(row.label+' '+row.provider).toLowerCase().includes(query.trim().toLowerCase()))
  const editing=rows.find(row=>row.id===draft?.id)
  const hasKey=editing?.hasKey
  async function act(action:Action){
    setBusy(true)
    setNotice('')
    try{
      const result=await window.desktopWindow.models(action)
      if(result.error){setNotice(result.error);return}
      setCatalog(result)
      if(action.type!=='list'){
        if(action.type==='save'){
          setQuery('')
          const saved=action.profile.id||result.models.find(row=>!catalog.models.some(m=>m.id===row.id))?.id
          setResults(prev=>{
            const next={...prev}
            if(saved){
              if(prev[':draft'])next[saved]=prev[':draft']
              else delete next[saved]
            }
            delete next[':draft']
            return next
          })
        }
        setDraft(undefined)
        setRemove('')
        const response=await fetch('/api/models')
        if(!response.ok)throw new Error()
        applyManagedCatalog(await response.json())
        setNotice(action.type==='remove'?'已移除个人模型':'已保存模型配置')
      }
    }catch{
      setNotice('无法同步模型目录，请重新打开客户端检查配置。')
    }finally{setBusy(false)}
  }
  useEffect(()=>{void act({type:'list'})},[])
  function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(!draft || busy)return
    const data=new FormData(event.currentTarget)
    void act({type:'save',profile:draft,password:String(data.get('password')||''),
      clear:data.has('clear'),useDefault:data.has('useDefault')})
  }
  const [results,setResults]=useState<Record<string,ProbeResult>>({})
  const [testing,setTesting]=useState('')
  const [directory,setDirectory]=useState<ProbeResult>()
  const [filter,setFilter]=useState('')
  const [opened,setOpened]=useState(false)
  const lookup=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if(opened)lookup.current?.scrollIntoView({block:'nearest'})
  },[opened])
  const canList=!!draft&&!cli&&(draft.source==='cloud'||draft.protocol==='openai-chat')
  const needsList=canList&&!draft?.model.trim()
  const matches=directory?.ids?.filter(id=>id.toLowerCase().includes(filter.toLowerCase().trim()))||[]
  function resetDirectory(){
    setDirectory(undefined);setFilter('');setOpened(false)
  }
  async function discover(){
    if(!draft||!form.current||busy||testing)return
    const endpoint=form.current.querySelector<HTMLInputElement>('[name=endpoint]')
    if(!endpoint?.reportValidity())return
    const data=new FormData(form.current)
    setTesting(':directory')
    resetDirectory();clearProbe();setNotice('')
    try{
      const result=await window.desktopWindow.testModel({profile:draft,password:String(data.get('password')||''),clear:data.has('clear'),discover:true})
      setDirectory(result)
      setOpened(!!result.ids?.length)
    }catch{setDirectory({state:'error',message:'无法获取目录，请重试或手动填写模型 ID。'})}
    finally{setTesting('')}
  }
  function chooseModel(id:string){
    if(!draft)return
    const autoName=!draft.label.trim()||draft.label===draft.model||(!editing&&(draft.label===draft.provider||templates[mode].some(t=>t[0]===draft.label)))
    setDraft({...draft,model:id,label:autoName?id.slice(0,160):draft.label})
    setOpened(false);setFilter('');clearProbe()
  }
  const form=useRef<HTMLFormElement>(null)
  const hint=mode==='chat'?'发送一条短消息，可能消耗少量额度':'只检查接口响应，不生成内容'
  const clearProbe=()=>setResults(prev=>{const next={...prev};delete next[':draft'];return next})
  function edit(profile?:Profile){
    clearProbe()
    resetDirectory()
    setChoosing(false)
    setDraft(profile)
    setNotice('')
    setRemove('')
  }
  async function test(id:string){
    if(testing||busy)return
    let input:ProbeInput={id}
    if(draft){
      if(!form.current?.reportValidity())return
      const data=new FormData(form.current)
      input={profile:draft,password:String(data.get('password')||''),clear:data.has('clear')}
    }
    setTesting(id)
    setNotice('')
    try{
      const result=await window.desktopWindow.testModel(input)
      setResults(prev=>({...prev,[id]:result}))
    }catch{setResults(prev=>({...prev,[id]:{state:'error',message:'检测失败，请稍后重试。'}}))}
    finally{setTesting('')}
  }
  function testButton(id:string){
    const loading=testing===id
    return <button type="button" className="probe-trigger" aria-busy={loading} disabled={busy||!!testing} title={hint} onClick={()=>test(id)}>
      {loading?<LoaderCircle size={16}/>:<Activity size={16}/>}{loading?'测试中…':Object.hasOwn(results,id)?'重新测试':'测试连接'}</button>
  }
  function resultLine(id:string){
    const r=Object.hasOwn(results,id)?results[id]:undefined
    const pending=testing===id
    if(!pending&&!r)return null
    const status=pending?'pending':r!.state
    const label={ok:'对话可用',limited:'部分验证',pending:'正在连接',error:'测试失败'}[status]
    return <motion.div aria-live="polite" key={status} className="probe-result" data-state={status} initial={{opacity:0,y:-4}} animate={{opacity:1,y:0}}>
      <b>{label}</b>{!pending&&r&&r.ms!==undefined&&<time>{r.ms} ms</time>}
      <span>{pending?'正在等待服务响应…':r?.message}</span></motion.div>
  }
  const lock=busy||!!testing
  const slide={initial:{opacity:0,y:8},animate:{opacity:1,y:0},transition:{duration:.24}}
  return <MotionConfig reducedMotion="user"><section className="profiles service-hub">
    <header>
      <div>{(draft||choosing)&&<button type="button" className="back-link" disabled={lock} onClick={()=>edit()}><ChevronLeft size={16}/>模型服务</button>}
        <h2>{draft?(editing?'编辑':'添加')+modes[mode]+'模型':choosing?'选择模型厂商':'模型服务'}</h2>
        {!draft&&!choosing&&<p>选择默认模型，检查云端和本机服务的连接状态。</p>}</div>
      {choosing?null:!draft?<button className="primary" disabled={lock} onClick={()=>{if(mode==='chat'){setChoosing(true);setVendorQuery('');setNotice('')}else edit(fromTemplate(mode))}}><Plus size={16}/>添加模型</button>:
        <span className="protocol">{draft.protocol}</span>}
    </header>
    {choosing?<motion.div key="providers" {...slide}>
      <label className="service-search vendor-search"><Search size={16}/><input autoFocus type="search" placeholder="搜索厂商、订阅或本地服务" value={vendorQuery} onChange={e=>setVendorQuery(e.target.value)}/></label>
      {['云端 API','订阅账号','本机服务','自定义'].map(group=>{
        const entries=chatProviders.map((item,index)=>({item,index})).filter(({item})=>
          (item[1].endsWith('-cli')?'订阅账号':item[3].startsWith('http:')?'本机服务':item[0]==='自定义配置'?'自定义':'云端 API')===group&&item.join(' ').toLowerCase().includes(vendorQuery.trim().toLowerCase()))
        return entries.length?<section className="vendor-group" key={group}><h3>{group} <small>{entries.length}</small></h3><div>
          {entries.map(({item,index})=><button key={item[0]} type="button" onClick={()=>edit(fromTemplate(mode,index))}>
            <img className="vendor-logo" src={providerLogo(item[2])} alt=""/>{item[0]}</button>)}
        </div></section>:null
      })}
      <p className="vendor-empty">没有匹配的厂商，请尝试其他关键词。</p>
    </motion.div>:draft?<motion.form {...slide} key="edit" ref={form} onSubmit={save} autoComplete="off" onChange={e=>{if(e.target.name!=='useDefault')clearProbe()
      if(['endpoint','password','clear','provider'].includes(e.target.name))resetDirectory()}}>
      <fieldset disabled={lock}>
        <div className="service-group wide"><img className="vendor-logo" src={providerLogo(draft.provider)} alt=""/><strong>{draft.provider||'模型信息'}</strong>
        {mode==='chat'&&!editing&&<button type="button" className="change-vendor" onClick={()=>{edit();setChoosing(true)}}>更换厂商</button>}</div>
        {mode==='chat'&&help[draft.provider]&&<small className="vendor-help wide">{help[draft.provider]}</small>}
        {!editing&&mode!=='chat'&&<label className="wide">服务模板<select defaultValue="0" onChange={event=>{
          resetDirectory()
          setDraft(fromTemplate(mode,Number(event.target.value)))
          const password=form.current?.querySelector<HTMLInputElement>('[name=password]')
          if(password)password.value=''
        }}>{templates[mode].map(([title],index)=><option key={title} value={index}>{title}</option>)}</select></label>}
        {!cli&&<div className="source-field">部署位置<div className="source-choice" role="group" aria-label="部署位置">{(['cloud','local'] as const).map(source=>
          <button key={source} type="button" aria-pressed={draft.source===source} onClick={()=>{setDraft({...draft,source});clearProbe();resetDirectory()}}>
          {draft.source===source&&<motion.i layoutId="source-active"/>}
          {source==='cloud'?<Cloud size={16}/>:<Monitor size={16}/>}{source==='cloud'?'云端':'本机'}</button>)}</div></div>}
        {([['label','显示名称'],['provider','供应商'],['model','模型 ID']] as const).map(([field,name])=>
          (cli&&field==='provider')||(canList&&field==='model')?null:<label key={field}>{field==='model'&&draft.protocol==='azure-openai'?'部署名称':name}<input required name={field} maxLength={160} placeholder={field==='model'?'填写供应商提供的精确模型 ID':name}
            value={draft[field]} onChange={event=>setDraft({...draft,[field]:event.target.value})}/></label>)}
        {!cli&&<><div className="service-group wide"><Cable size={18}/><strong>连接配置</strong></div>
        <label className="wide">完整接口地址<input required maxLength={1024} name="endpoint" type="url" spellCheck={false} placeholder="填写包含接口路径的 URL"
          value={draft.endpoint} onChange={event=>setDraft({...draft,endpoint:event.target.value})}/></label>
        <label className="wide">API Key
          <div className="secret-field"><KeyRound size={16}/><input type="password" name="password" autoComplete="new-password" placeholder={hasKey?'已加密保存，留空沿用原密钥':'按服务要求填写，保存时在本机加密'}/></div>
        </label>
        </>}
        {canList&&<div className="model-discovery wide">
          <div className="lookup-field"><label htmlFor="selected-provider-model">{draft.protocol==='azure-openai'?'部署名称':'模型 ID'}</label>
            <div className="lookup-line">
              <input id="selected-provider-model" type="text" name="model" value={draft.model} maxLength={512} required autoComplete="off" spellCheck={false}
                placeholder="点击右侧按钮获取列表，或手动输入" onChange={e=>{setDraft({...draft,model:e.target.value});setOpened(false)}}/>
              <button className="probe-trigger" type="button" disabled={lock} aria-busy={testing===':directory'} onClick={()=>void discover()}>
                {testing===':directory'?<LoaderCircle size={16}/>:<Activity size={16}/>}{testing===':directory'?'正在获取…':directory?.ids?'刷新列表':'测试连接并获取模型'}
              </button>
            </div>
          </div>
          {directory&&<div className="lookup-meta" role="status">
            {directory.ids&&<button type="button" aria-expanded={opened} onClick={()=>setOpened(!opened)}>{opened?'收起':'选择模型'} · {directory.ids.length} 个</button>}
            <small>{directory.message}</small>
          </div>}
          {opened&&directory?.ids&&<motion.div {...slide} ref={lookup} className="lookup-menu">
            <label className="service-search"><Search size={16}/><input type="search" aria-label="搜索模型 ID" placeholder="搜索模型 ID" value={filter}
              onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();if(matches.length===1)chooseModel(matches[0])}if(event.key==='Escape')setOpened(false)}}
              onChange={event=>{event.stopPropagation();setFilter(event.target.value)}}/></label>
            <div className="lookup-results" role="group" aria-label="厂商返回的模型">
              {matches.map(id=><button key={id} type="button" aria-pressed={draft.model===id} onClick={()=>chooseModel(id)}>
                <img src={providerLogo(draft.provider)} alt=""/><span>{id}</span>{draft.model===id&&<Check size={16}/>}
              </button>)}
              {!matches.length&&<p>未找到匹配的模型</p>}
            </div>
          </motion.div>}
        </div>}
        <div className="service-options wide">
          {hasKey&&<label><input name="clear" type="checkbox"/>清除已保存的密钥</label>}
          {draft.protocol==='forge-txt2img'&&<label><input type="checkbox" checked={!!draft.forgeHires} onChange={event=>setDraft({...draft,forgeHires:event.target.checked})}/>启用高清重绘</label>}
          {!editing?.isDefault&&<label><input type="checkbox" name="useDefault" defaultChecked={!rows.length}/>设为默认{modes[mode]}模型</label>}
        </div>
      </fieldset>
      {!needsList&&<div className="test-zone">{testButton(':draft')}<small>{hint}。测试不会保存修改。</small></div>}
      {resultLine(':draft')}
      <footer><button type="button" disabled={lock} onClick={()=>edit()}>取消</button>
        <button className="primary" type="submit" disabled={lock||needsList}>{busy?'保存中…':'保存配置'}<Check size={16}/></button></footer>
    </motion.form>:<motion.div key="list" {...slide}>
      <div className="service-tools">
        <nav aria-label="模型类型">{(Object.keys(modes) as Mode[]).map(key=>
          <button type="button" key={key} disabled={busy} aria-pressed={key===mode} onClick={()=>{setMode(key);setQuery('');setRemove('');setNotice('')}}>
            {key===mode&&<motion.i layoutId="service-tab" transition={{type:'spring',stiffness:430,damping:36}}/>}
            <GlyphTitle mode={key}/>{modes[key]}<small>{catalog.models.filter(row=>row.mode===key).length}</small>
          </button>)}</nav>
        <label className="service-search"><Search size={16}/><input type="search" aria-label="搜索模型或厂商" value={query} placeholder="搜索模型或厂商" onChange={event=>{setQuery(event.target.value);setRemove('')}}/></label>
      </div>
      <motion.div className="service-list" key={mode} {...slide}>
        <div className="test-hint"><Activity size={15}/>{hint}</div>
        {filtered.map(row=><article key={row.id}>
          <b className="model-mark" aria-hidden="true" data-brand={row.provider}>
            <img src={providerLogo(row.provider)} alt=""/>
          </b>
          <div className="identity"><strong title={row.label}>{row.label}</strong><small>{row.provider} · {row.source==='local'?'本机':'云端'} · {row.personal?'个人':'预置'}</small></div>
          {remove===row.id?<><button disabled={lock} onClick={()=>setRemove('')}><X size={16}/>取消</button>
            <button className="danger" disabled={lock} onClick={()=>act({type:'remove',id:row.id})}>确认移除</button></>:
            <div className="row-actions">{row.isDefault?<span className="chosen"><Check size={14}/>默认</span>:<button disabled={lock} onClick={()=>act({type:'default',id:row.id})}>设为默认</button>}
            {testButton(row.id)}
            {row.personal&&<><button title="编辑" disabled={lock} aria-label="编辑" onClick={()=>edit(row.personal)}><Pencil size={16}/></button>
              <button title="移除" disabled={lock} aria-label="移除" onClick={()=>setRemove(row.id)}><Trash2 size={16}/></button></>}</div>}
          {resultLine(row.id)}
        </article>)}
        {!filtered.length&&!busy&&<p className="directory-empty">{query?'没有匹配的模型':'还没有'+modes[mode]+'模型'}</p>}
      </motion.div>
    </motion.div>}
    {notice&&<p role="status" key={notice}>{notice}</p>}
  </section></MotionConfig>
}
function GlyphTitle({mode}:{mode:Mode}){
  const Icon=glyphs[mode]
  return <Icon size={17}/>
}
export class ModelPanel extends HTMLElement {
  private root?:Root
  connectedCallback(){
    this.root=createRoot(this)
    this.root.render(<ModelSettings/>)
  }
  disconnectedCallback(){
    this.root?.unmount()
    this.root=undefined
  }
}
