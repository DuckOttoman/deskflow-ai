import {useState} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {motion, MotionConfig} from 'motion/react'
import {Pencil, Trash2, Plus, BookOpen} from 'lucide-react'

type Item = {id:string,text:string,enabled:boolean}
type Memory = {enabled:boolean,items:Item[]}
const key='memory-v1'
const storage=window.desktopWindow.storage

function MemorySettings(){
  const [memory,setMemory]=useState<Memory>(()=>JSON.parse(storage.getItem(key) || 'null') ?? {enabled:false,items:[]})
  const [draft,setDraft]=useState<Item>()
  const [removing,setRemoving]=useState('')
  const [error,setError]=useState('')
  function save(next:Memory){
    try{
      storage.setItem(key,JSON.stringify(next))
      setMemory(next)
      setDraft(undefined)
      setRemoving('')
      setError('')
    }catch{setError('无法保存记忆，请检查本地存储空间。')}
  }
  function update(item:Item){
    const text=item.text.trim()
    if(!text)return
    const items=item.id?memory.items.map(old=>old.id===item.id?{...item,text}:old):
      [...memory.items,{...item,text,id:crypto.randomUUID()}]
    save({...memory,items})
  }
  return <MotionConfig reducedMotion="user"><section className="profiles memories">
    <header><h2>长期记忆</h2>
      <button role="switch" aria-checked={memory.enabled} disabled={!!draft}
        onClick={()=>save({...memory,enabled:!memory.enabled})}>
        {memory.enabled?'已开启':'已关闭'}<span><motion.i animate={{x:memory.enabled?18:0}}/></span>
      </button>
    </header>
    <p>只记录你手动添加的内容。开启后，每次对话都会将勾选的记忆发给当前模型，包括所选的云端服务。关闭后仍保留本地记录。</p>
    <header><strong>我的偏好 · {memory.items.length} / 20</strong>
      <button className="primary" disabled={!!draft || memory.items.length>=20}
        onClick={()=>{setRemoving('');setDraft({id:'',text:'',enabled:true})}}><Plus size={16}/>添加记忆</button>
    </header>
    {draft && <motion.form initial={{opacity:0,y:-5}} animate={{opacity:1,y:0}}
      onSubmit={event=>{event.preventDefault();update(draft)}}>
      <textarea autoFocus aria-label="记忆内容" rows={4} maxLength={300} value={draft.text}
        placeholder="例如，解释算法时先给直观例子，再写 Python 代码。"
        onChange={event=>setDraft({...draft,text:event.target.value})}/>
      <footer><small>{draft.text.length} / 300</small>
        <button type="button" onClick={()=>setDraft(undefined)}>取消</button>
        <button type="submit" className="primary" disabled={!draft.text.trim()}>保存</button>
      </footer>
    </motion.form>}
    {error && <p role="alert">{error}</p>}
    <div className="directory">
      {!memory.items.length && !draft && <p><BookOpen size={22}/>还没有保存的记忆</p>}
      {memory.items.map(item=><article key={item.id}>
        <input aria-label="在对话中使用" type="checkbox" disabled={!!draft} checked={item.enabled}
          onChange={()=>update({...item,enabled:!item.enabled})}/>
        <div>{item.text}</div>
        {removing===item.id?<><button onClick={()=>setRemoving('')}>取消</button>
          <button className="danger" onClick={()=>save({...memory,items:memory.items.filter(row=>row.id!==item.id)})}>确认删除</button></>:
          <><button aria-label="编辑记忆" disabled={!!draft} onClick={()=>{setRemoving('');setDraft(item)}}><Pencil size={16}/></button>
          <button aria-label="删除记忆" disabled={!!draft} onClick={()=>setRemoving(item.id)}><Trash2 size={16}/></button></>}
      </article>)}
    </div>
  </section></MotionConfig>
}

export class MemoryPanel extends HTMLElement{
  private root?:Root
  connectedCallback(){
    this.root=createRoot(this)
    this.root.render(<MemorySettings/>)
  }
  disconnectedCallback(){this.root?.unmount()}
}
