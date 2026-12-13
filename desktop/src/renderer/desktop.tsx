import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AnimatePresence, motion, MotionConfig } from 'motion/react'
import { Layers, Minus, Square, Copy, X, Search, Plus, History, FolderOpen, Settings, BookOpen, SunMoon, ArrowUpRight } from 'lucide-react'
import './index.css'
import { ModelPanel } from './ModelSettings'
import { MemoryPanel } from './Memory'
import type { Action, Catalog, ProbeInput, ProbeResult } from '../models'

declare global {
  interface Window {
    uiLocale?: { t: (value:string) => string }
    desktopWindow: {
      storage:Pick<Storage,'getItem'|'setItem'>
      testModel(input:ProbeInput):Promise<ProbeResult>
      models(action:Action):Promise<Catalog>
      minimize(): void
      maximize(): void
      close(): void
      onMaximize(handler: (value: boolean) => void): () => void
    }
  }
}

const actions = [
  { name:'新对话', icon:Plus, selector:'#brandIcon', key:'Ctrl + N' },
  { name:'对话记录', icon:History, selector:'#expandSidebar', key:'Ctrl + H' },
  { name:'资产库', icon:FolderOpen, selector:'[data-page="assets"]' },
  { name:'提示词库', icon:BookOpen, selector:'#presetPicker' },
  { name:'切换明暗模式', icon:SunMoon, selector:'#toggleMode' },
  { name:'设置', icon:Settings, selector:'[data-page="settings"]', key:'Ctrl + ,' }
]

function trigger(selector: string) {
  document.querySelector<HTMLElement>(selector)?.click()
}

function Desktop() {
  const [maximized, setMaximized] = useState(false)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const controls = window.desktopWindow
  const results = actions.filter(action => (window.uiLocale?.t(action.name) ?? action.name).toLowerCase().includes(query.trim().toLowerCase()) && document.querySelector(action.selector))
  function toggle() {
    setOpen(value => !value)
    setSelected(0)
    setQuery('')
  }
  function run(selector: string) {
    toggle()
    trigger(selector)
  }
  useEffect(() => controls.onMaximize(setMaximized), [controls])
  useEffect(() => {
    const hotkey = (event: KeyboardEvent) => {
      if (event.isComposing || document.querySelector('dialog[open],.drawer-open')) return
      if (event.key === 'Escape' && open) {
        setOpen(false)
        return
      }
      if (!event.ctrlKey || event.altKey || event.shiftKey) return
      const key = event.key.toUpperCase()
      const action = actions.find(item => item.key === 'Ctrl + ' + key)
      if (key !== 'K' && !action) return
      event.preventDefault()
      if (action) {
        setOpen(false)
        trigger(action.selector)
      } else toggle()
    }
    document.addEventListener('keydown', hotkey)
    return () => document.removeEventListener('keydown', hotkey)
  }, [open])
  useEffect(() => {
    const shell = document.querySelector<HTMLElement>('.shell')!
    shell.inert = open
    return () => { shell.inert = false }
  }, [open])
  return <MotionConfig reducedMotion="user">
    <div className="caption">
      <div className="product"><Layers size={18}/>Deskflow</div>
      <button className="quick" onClick={toggle}><Search size={15}/>快速操作<kbd>Ctrl K</kbd></button>
      <div className="controls">
        <button aria-label="最小化" onClick={controls.minimize}><Minus/></button>
        <button aria-label={maximized?'还原':'最大化'} onClick={controls.maximize}>{maximized?<Copy/>:<Square/>}</button>
        <button aria-label="关闭" onClick={controls.close}><X/></button>
      </div>
    </div>
    <AnimatePresence>
      {open && <motion.div className="veil" initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:.16}}
        onMouseDown={event=>{if(event.target===event.currentTarget)toggle()}}>
        <motion.section role="dialog" aria-label="快速操作" aria-modal="true" className="commands"
          initial={{y:-18,scale:.97}} animate={{y:0,scale:1}} exit={{y:-8,scale:.99}}
          transition={{type:'spring',stiffness:420,damping:32}}>
          <label><Search size={19}/><input autoFocus placeholder="搜索操作" value={query}
            onChange={event=>{setQuery(event.target.value);setSelected(0)}}
            onKeyDown={event=>{
              if (!results.length || event.nativeEvent.isComposing) return
              if(event.key==='Enter')run(results[selected].selector)
              if(['ArrowDown','ArrowUp'].includes(event.key)){
                event.preventDefault()
                setSelected((selected+(event.key==='ArrowDown'?1:-1)+results.length)%results.length)
              }
            }}/><button onClick={toggle}>Esc</button></label>
          {results.map(({name,icon:Icon,selector,key},index)=>
            <button key={name} className="command" onMouseEnter={()=>setSelected(index)} onClick={()=>run(selector)}>
              {index===selected && <motion.span layoutId="selection" transition={{type:'spring',stiffness:500,damping:36}}/>}
              <Icon size={18}/>{name}{key?<kbd>{key}</kbd>:<ArrowUpRight size={15}/>}
            </button>)}
          {!results.length && <p>没有匹配的操作</p>}
        </motion.section>
      </motion.div>}
    </AnimatePresence>
  </MotionConfig>
}

const host = document.createElement('div')
host.id = 'desktop'
document.body.prepend(host)
createRoot(host).render(<Desktop/>)
customElements.define('deskflow-models',ModelPanel)
customElements.define('deskflow-memory',MemoryPanel)
