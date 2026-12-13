import { test } from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {randomUUID} from 'node:crypto'

function setup(){
  const ctx=vm.createContext({Blob,TextDecoder,crypto:{randomUUID},customElements:{define(){}},HTMLElement:class{}})
  for(const f of ['vendor/js-yaml.min.js','skill-files.js','skill-import.js'])
    vm.runInContext(readFileSync(new URL('../'+f,import.meta.url),'utf8'),ctx)
  return ctx
}
function file(path,data='x'){
  const f=new File([data],path.split('/').pop())
  Object.defineProperty(f,'webkitRelativePath',{value:'project-interview/'+path})
  return f
}
test('package snapshot, tool scopes and bundled example',async()=>{
  const c=setup()
  const files=['SKILL.md','assets/outline.md','scripts/count.js','references/questions.md'].map(path=>
    file(path,readFileSync(new URL('../examples/skills/project-interview/'+path,import.meta.url))))
  const {item,blobs}=await c.readSkillFolder([...files,file('scripts/.env'),file('other.txt'),file('assets/sample.png')])
  assert.equal(item.files.length,4)
  assert.equal(c.packageTools(item,{read:false}).length,0)
  assert.equal(c.packageTools(item,{projectCheck:false}).length,1)
  assert.equal(c.packageToolsForPath(item.files[3],'skillRead'),false)
  assert.equal(c.packageToolsForPath(item.files[0],'skillRun'),false)
  const script=await c.packageText(blobs[1])
  let output
  vm.runInNewContext(script,{skillInput:'a 好',console:{log:s=>output=s}})
  assert.equal(JSON.parse(output).characters,2)
  c.prefs={installedSkills:[]}
  const result=await c.packageInvoke(item,{id:'skillRun'},{file:'scripts/count.js'},()=>assert.fail())
  assert.equal(result.failed,true)
})
test('invalid paths, collisions, missing manifest and oversize attachments',async()=>{
  const c=setup()
  for(const files of [[file('assets/../data')],[file('references/A'),file('references/a')],[file('other.md')],
    [{webkitRelativePath:'demo/assets/big',size:34*1024*1024}]])
    await assert.rejects(c.readSkillFolder(files))
})
