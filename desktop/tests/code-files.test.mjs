import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,realpath,rm,writeFile,link,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {searchCode,createDirectory,moveSource,sourceChunk,codePath,snapshot,draft,commit,listSources} from '../src/main/codeFiles.ts'

test('project accepts only relative source paths',()=>{
  for(const name of ['../a.js','/etc/a.js','C:/a.js','.env','a.js:alt.js','.git/test.js','node_modules/x.js','aux.js','foo\\a.js'])
    assert.throws(()=>codePath(name))
  assert.deepEqual(codePath('src/代码.py'),['src','代码.py'])
})
test('reviewed draft preserves CRLF and rejects ambiguous replacements',()=>{
  assert.equal(draft('a\r\nb\r\n','x\ny','a\nb').next,'x\r\ny\r\n')
  assert.throws(()=>draft('a a','x','a'))
  assert.throws(()=>draft('hello','x',null))
})
test('no early writes, no linked targets, no stale commits',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'deskflow-test-')))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const file='demo.js',target=join(root,file),signal=new AbortController().signal
  const first=draft(null,'1+1')
  assert.equal((await snapshot(root,file)).text,null)
  await commit(root,file,null,first.next,signal)
  const second=draft(first.next,'1+2','1+1')
  assert.equal(await readFile(target,'utf8'),'1+1')
  await assert.rejects(commit(root,file,first.next,second.next,AbortSignal.abort()))
  await commit(root,file,first.next,second.next,signal)
  await writeFile(target,'other editor')
  await assert.rejects(commit(root,file,second.next,'overwrite',signal))
  assert.equal(await readFile(target,'utf8'),'other editor')
  await writeFile(join(root,'.env'),'ignored')
  assert.deepEqual(await listSources(root,'',signal),[file])
  await link(target,join(root,'linked.js'))
  await assert.rejects(snapshot(root,file))
})

test('source pages preserve short files, escaped text and surrogate boundaries',()=>{
  const sample=' '.repeat(24250)+'aiSearch'
  assert.deepEqual(sourceChunk(sample),{offset:0,length:24258,text:sample,nextOffset:null,complete:true})
  const file='a'.repeat(47999)+'😀'+'"'.repeat(36000)+'end'
  assert.equal(sourceChunk('a'.repeat(50000)).nextOffset,48000)
  assert.ok(JSON.stringify(sourceChunk(file,0,36000).text).length<=36000)
  let offset=0,joined=''
  do{
    const part=sourceChunk(file,offset)
    assert.ok(part.text.length>0&&JSON.stringify(part.text).length<=52000)
    assert.ok(!part.text.endsWith('\uD83D'))
    joined+=part.text
    offset=part.nextOffset
  }while(offset!==null)
  assert.equal(joined,file)
})

test('batch applies all replacements against one snapshot, retaining CRLF and literal text',()=>{
  const src='A\r\nB\r\nC'
  const patch=draft(src,undefined,undefined,[{before:'A',text:'C'},{before:'C',text:'$\u0026\nD'}])
  assert.equal(patch.next,'C\r\nB\r\n$&\r\nD')
})
test('batch rejects overlap, missing matches, mixed formats, new files and too many edits',()=>{
  const good={before:'ab',text:'x'}
  const batch=edits=>draft('abc',undefined,undefined,edits)
  assert.throws(()=>batch([good,{before:'bc',text:'y'}]),/重叠/)
  assert.throws(()=>batch([good,{before:'missing',text:'y'}]),/未找到/)
  assert.throws(()=>draft('abc','x','ab',[good]))
  assert.throws(()=>draft(null,undefined,undefined,[good]))
  assert.throws(()=>batch(Array(13).fill(good)))
})

test('literal search skips hidden paths, reports line numbers and bounds output',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'deskflow-search-')))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const signal=new AbortController().signal
  await writeFile(join(root,'main.js'),'first\nsum(a)\nsum(b)')
  await writeFile(join(root,'.secret.js'),'sum(a)')
  const result=await searchCode(root,'sum(',signal)
  assert.deepEqual(result.hits.map(h=>[h.file,h.line]),[['main.js',2],['main.js',3]])
  await writeFile(join(root,'many.js'),'sum(\n'.repeat(90))
  assert.equal((await searchCode(root,'sum(',signal)).hits.length,30)
  await assert.rejects(searchCode(root,'sum(',AbortSignal.abort()))
})
test('project directories and moves reject traversal, changed sources and existing targets',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'deskflow-move-')))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const signal=new AbortController().signal
  await assert.rejects(createDirectory(root,'../test',signal))
  await createDirectory(root,'src',signal)
  await writeFile(join(root,'a.js'),'new')
  await writeFile(join(root,'src/b.js'),'keep')
  await assert.rejects(moveSource(root,'a.js','src/b.js','new',signal))
  await assert.rejects(moveSource(root,'a.js','src/c.js','old',signal))
  await assert.rejects(moveSource(root,'a.js','src/c.js','new',AbortSignal.abort()))
  await moveSource(root,'a.js','src/c.js','new',signal)
  assert.equal((await snapshot(root,'a.js')).text,null)
  assert.equal((await snapshot(root,'src/b.js')).text,'keep')
  assert.equal((await snapshot(root,'src/c.js')).text,'new')
})
