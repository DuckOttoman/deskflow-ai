import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

const source=readFileSync(new URL('../agent-workflows.js',import.meta.url),'utf8')
function setup(){
  const context=vm.createContext({
    prefs:{},state:{project:'p'},activeConversation:'a',codeSession:null,multiStep:false,
    window:{desktopWindow:{connectors(){}}},document:{addEventListener(){}},
    customElements:{define(){}},HTMLElement:class {}
  })
  vm.runInContext(source,context)
  return context
}

test('MCP needs connector permission and assistant selection, independently of local tools',()=>{
  const c=setup()
  c.prefs.agentServices=[1,2]
  c.prefs.agentTools={writer:{ids:[2,3]}}
  const options=c.executionOptions({id:'writer'})
  assert.deepEqual([...options.ids],[2])
  assert.equal(options.computer,false)
  assert.equal(c.executionOptions({id:'other'}),null)
  c.prefs.agentServices=[1]
  assert.equal(c.executionOptions({id:'writer'}),null)
  c.multiStep=true
  assert.equal(c.executionOptions({id:'writer'}).search,false)
  assert.equal(c.executionOptions({id:'builtin-web'}).search,true)
  c.prefs.agentTools['builtin-web']={search:false}
  assert.equal(c.executionOptions({id:'builtin-web'}).search,false)
  delete c.window.desktopWindow
  assert.equal(c.executionOptions({id:'builtin-web'}),null)
})

test('legacy skills stay intact and drafts are scoped to conversation and space',()=>{
  const c=setup()
  c.prefs.skills=[{id:'old',name:'旧技能',text:'保留原文'}]
  vm.runInContext("pendingSkill={id:'old',conversation:'a',project:'p'}",c)
  assert.match(c.withWorkflow('问题',c.draftSkill()),/1\. 保留原文/)
  assert.equal(c.prefs.skills[0].steps,undefined)
  c.state.project='q'
  assert.equal(c.draftSkill(),undefined)
  c.state.project='p'
  c.activeConversation='b'
  assert.equal(c.withWorkflow('问题',c.draftSkill()),'问题')
  assert.match(c.withWorkflow('问题',c.workflows().find(s=>s.id==='paper')),/交付要求/)
})
