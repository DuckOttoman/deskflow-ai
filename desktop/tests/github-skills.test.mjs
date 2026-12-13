import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {githubSource,downloadSkill} from '../src/main/githubSkills.ts'

test('public GitHub root, tree and manifest links',()=>{
  const base='https://github.com/example/demo'
  assert.equal(githubSource(base).ref,'HEAD')
  assert.deepEqual(githubSource(base+'/tree/main/skills/sample'),githubSource(base+'/blob/main/skills/sample/SKILL.md'))
  for(const bad of [base+'/blob/main/secret',base+'/tree/main/%2e%2e',base+'?token=x','http://github.com/x/y','https://github.com.example.org/x/y','https://user@github.com/x/y'])
    assert.throws(()=>githubSource(bad))
})
test('only requested package files are fetched and verified',async t=>{
  const source=githubSource('https://github.com/example/demo/tree/main/sample')
  const bytes=Buffer.from('example')
  const sha=createHash('sha1').update('blob 7\0example').digest('hex')
  const tree=['sample/SKILL.md','sample/scripts/demo.js','sample/.env','other/assets/a','sample/assets/.secret'].map(path=>({mode:'100644',path,type:'blob',size:7,sha}))
  const run=()=>downloadSkill(source,new AbortController().signal)
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    assert.equal(opts.redirect,'error')
    if(url.endsWith('/trees/main?recursive=1'))return Response.json({tree})
    assert.equal(url,'https://api.github.com/repos/example/demo/git/blobs/'+sha)
    return new Response(bytes)
  })
  assert.deepEqual((await run()).files.map(f=>f.path),['SKILL.md','scripts/demo.js'])
  tree[0].mode='120000'
  await assert.rejects(run,/符号链接/)
  tree[0].mode='100644'
  bytes[0]=0
  await assert.rejects(run,/校验失败/)
})
