import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

const fixture=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
function harness(){
  const ctx=vm.createContext({customElements:{define(){}},HTMLElement:class{},prefs:{},save:()=>true,
    document:{addEventListener(){}},TextDecoder})
  for(const file of ['vendor/js-yaml.min.js','skill-import.js','agent-workflows.js'])vm.runInContext(fixture(file),ctx)
  return ctx
}
test('real sample, UTF-8 BOM, Windows newlines and folded YAML descriptions',()=>{
  const c=harness()
  const sample=fixture('examples/skills/project-interview/SKILL.md')
  const item=c.parseSkillMarkdown('\uFEFF'+sample.replaceAll('\n','\r\n'))
  assert.equal(item.id,'md:project-interview')
  assert.match(item.body,/^# 项目/)
  const second=c.parseSkillMarkdown('---\nname: demo\ndescription: >\n  Hello\n  World\nallowed-tools: shell\n---\n## Prompt\n---\nEnd')
  assert.equal(second.summary,'Hello World')
  assert.equal(second.body,'## Prompt\n---\nEnd')
  assert.equal(second['allowed-tools'],undefined)
  c.persistSkills([second])
  assert.match(c.withWorkflow('ask',c.workflows()[0]),/## Prompt/)
  assert.equal(c.withWorkflow('ask',null),'ask')
  c.save=()=>false
  assert.equal(c.persistSkills([]),false)
  assert.equal(c.prefs.installedSkills[0].name,'demo')
})
test('invalid or oversized files rejected before installation',async()=>{
  const c=harness()
  for(const header of ['','name: ','name: ../bad','name: bad--name','name: A','name: one\nname: two','name: [one]','name: !bad tag']){
    assert.throws(()=>c.parseSkillMarkdown('---\n'+header+'\ndescription: test\n---\n# Body'))
  }
  for(const body of [' ', 'a'.repeat(48001)])assert.throws(()=>c.parseSkillMarkdown('---\nname: demo\ndescription: hi\n---\n'+body))
  await assert.rejects(c.readSkillFile({name:'SKILL.md',size:200000}))
  await assert.rejects(c.readSkillFile(new File(['bad'],'other.md')))
  await assert.rejects(c.readSkillFile(new File([new Uint8Array([255])],'SKILL.md')))
  assert.equal(c.prefs.installedSkills,undefined)
})
