import { test } from 'node:test'
import assert from 'node:assert/strict'
import { projectCommand } from '../src/main/projectCommands.ts'
test('fixed commands accept syntax checks, never execute the inspected code and reject shell input',async()=>{
  const cmd=(op,code='',signal=new AbortController().signal)=>projectCommand(process.cwd(),op,signal,'main.js',code)
  assert.equal((await cmd('node --version')).ok,true)
  assert.equal((await cmd('node --check','throw Error()')).ok,true)
  assert.equal((await cmd('node --check','function bad(')).ok,false)
  await assert.rejects(cmd('node --version && echo other'))
  await assert.rejects(cmd('node --version','',AbortSignal.abort()))
})
