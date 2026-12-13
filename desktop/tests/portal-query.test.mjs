import test from 'node:test'
import assert from 'node:assert/strict'
import {runInNewContext} from 'node:vm'
import {inspectPortal,queryPage} from '../src/main/portalQuery.ts'

function inspect(document,topic='grades'){
  return runInNewContext('('+inspectPortal.toString()+')("'+topic+'","read")',{
    document,getComputedStyle:()=>({visibility:'visible'})
  })
}
const visible={getClientRects:()=>[{}]}
test('login screen stops before reading any fields or tables',()=>{
  assert.equal(inspect({querySelectorAll(selector){
    assert.equal(selector,'input[type=password]')
    return [visible]
  }}).login,true)
})
test('personal grades only, no class roster or unrelated results',()=>{
  function table(rows){
    return {querySelectorAll(selector){
      return selector.startsWith('table')?[{...visible,querySelectorAll:()=>rows.map(row=>({
        ...visible,querySelectorAll:()=>row.map(innerText=>({innerText}))
      }))}]:[]
    }}
  }
  const grades=table([['课程','成绩'],['数学','90']])
  assert.equal(inspect(grades).output,'课程\t成绩\n数学\t90')
  assert.equal(inspect(grades,'rank').output,undefined)
  assert.equal(inspect(table([['课程','姓名','成绩'],['数学','甲','90']])).output,undefined)
})
test('school frames only, respect cancellation',async()=>{
  const calls=[]
  const framesInSubtree=['https://other.example','https://fake.example.edu.cn.invalid','http://example.edu.cn','https://portal.example.edu.cn'].map(url=>({
    url,executeJavaScript:async()=>{calls.push(url);return {output:'sample'}}
  }))
  const win={isDestroyed:()=>false,webContents:{mainFrame:{framesInSubtree}}}
  const query=signal=>queryPage(win,'example.edu.cn','schedule',signal)
  await assert.rejects(query(AbortSignal.abort()),{name:'AbortError'})
  assert.equal((await query(new AbortController().signal)).host,'portal.example.edu.cn')
  assert.deepEqual(calls,['https://portal.example.edu.cn'])
})
