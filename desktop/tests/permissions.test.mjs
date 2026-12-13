import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { toolPermissions } from '../src/main/permissions.ts'

function setup(){
  const db=new DatabaseSync(':memory:')
  db.exec('CREATE TABLE documents(name TEXT PRIMARY KEY, content TEXT)')
  db.prepare('INSERT INTO documents VALUES (?,?)').run('deskflow-ui-v1',JSON.stringify({preferences:{agentServices:[4],agentTools:{dev:{ids:[4]},study:{ids:[]}}}}))
  return {db,policy:toolPermissions(db)}
}

test('read-only mode persists and blocks creation before dispatch',async()=>{
  const {db,policy}=setup()
  policy.change('write',false)
  const restart=toolPermissions(db)
  assert.equal(restart.flags().write,false)
  let calls=0
  for(const tool of ['read','write']){
    await restart.guard({type:'computer',tool},new AbortController(),async()=>{calls++;return {output:'ok'}})
  }
  assert.equal(calls,1)
  assert.deepEqual(restart.snapshot().events.map(row=>row.status),['已拦截','成功'])
  db.close()
})
test('pause interrupts a pending call, blocks new calls and retains scope preferences',async()=>{
  const {db,policy}=setup()
  policy.change('read',false)
  const controller=new AbortController()
  const pending=policy.guard({type:'search'},controller,()=>new Promise(resolve=>{
    controller.signal.addEventListener('abort',()=>resolve({cancelled:true}))
  }))
  policy.change('enabled',false)
  assert.equal((await pending).cancelled,true)
  const blocked=await policy.guard({type:'add'},new AbortController(),()=>assert.fail())
  assert.ok(blocked.error)
  policy.change('enabled',true)
  assert.equal(policy.flags().read,false)
  db.close()
})
test('MCP agent calls require service opt-in and audit omits parameters, results and credentials',async()=>{
  const {db,policy}=setup()
  const secret='private-sentinel'
  const action={type:'call',agentId:'dev',tool:'echo',token:secret,args:{sample:secret},runId:'demo'}
  const ok=await policy.guard({...action,id:4},new AbortController(),async()=>({output:secret}))
  assert.equal(ok.output,secret)
  for(const agentId of ['study',undefined]){
    const denied=await policy.guard({...action,id:4,agentId},new AbortController(),()=>assert.fail())
    assert.ok(denied.error)
  }
  await policy.guard({...action,id:5},new AbortController(),()=>assert.fail())
  assert.equal(policy.snapshot().events[0].status,'已拦截')
  assert.ok(!JSON.stringify(policy.snapshot()).includes(secret))
  db.close()
})
test('audit retains the latest 200 finished calls',async()=>{
  const {db,policy}=setup()
  for(let i=0;i<205;i++)await policy.guard({type:'search'},new AbortController(),async()=>({cancelled:true}))
  assert.equal(db.prepare('SELECT count(*) AS n FROM tool_audit').get().n,200)
  assert.equal(policy.snapshot().events[0].status,'已取消')
  db.close()
})

test('project operations obey file access policies before dispatch',async()=>{
  const {policy}=setup()
  for(const [scope,tool] of [['read','codeList'],['read','codeRead'],['write','codeEdit']]){
    policy.change(scope,false)
    const reply=await policy.guard({type:'code',tool,runId:'test'},new AbortController(),async()=>assert.fail())
    assert.ok(reply.error)
  }
})

test('automatic code access is opt-in, persists and never overrides file controls',async()=>{
  const {db,policy}=setup()
  assert.equal(policy.flags().fullCode,false)
  policy.change('fullCode',true)
  assert.equal(toolPermissions(db).flags().fullCode,true)
  policy.change('write',false)
  const blocked=await policy.guard({type:'code',tool:'codeEdit'},new AbortController(),async()=>assert.fail())
  assert.ok(blocked.error)
  const c=new AbortController()
  await policy.guard({type:'code',tool:'codeRead'},c,async()=>{
    policy.change('fullCode',false)
    assert.equal(c.signal.aborted,true)
    return {cancelled:true}
  })
  db.close()
})

test('automatic policy only grants ordinary local file operations and logs approval',async()=>{
  const {policy,db}=setup()
  const allowed=async(type,tool,file,newFile=false,runId='desktop')=>{
    const result=await policy.guard({type,tool,args:{file},runId},new AbortController(),async auto=>({granted:auto(newFile)}))
    return result.granted
  }
  assert.equal(await allowed('code','codeRead','main.js'),true)
  assert.equal(await allowed('code','codeRead','secrets.js'),false)
  assert.equal(await allowed('code','codeRead','main.js',false,'wx-1'),false)
  assert.equal(await allowed('code','codeEdit','new.js',true),false)
  assert.equal(await allowed('code','codeEdit','main.js'),false)
  assert.equal(await allowed('code','codeList'),false)
  policy.codeMode('manual')
  assert.equal(toolPermissions(db).flags().autoReadCode,false)
  assert.equal(await allowed('code','codeRead','main.js'),false)
  policy.codeMode('read')
  assert.equal(toolPermissions(db).flags().autoReadCode,true)
  policy.codeMode('auto')
  assert.equal(policy.flags().fullCode,false)
  assert.equal(await allowed('code','codeList'),true)
  assert.equal(await allowed('code','codeRead','main.js'),true)
  assert.match(policy.snapshot().events[0].label,/自动审批/)
  assert.equal(await allowed('code','codeRead','src/credentials.js'),false)
  assert.equal(await allowed('code','codeEdit','main.js'),false)
  assert.equal(await allowed('code','codeEdit','new.js',true),true)
  assert.equal(await allowed('code','codeEdit','secret.js',true),false)
  assert.equal(await allowed('computer','files'),false)
  policy.change('autoDocs',true)
  assert.equal(await allowed('computer','read','notes.md'),true)
  assert.equal(await allowed('computer','write','notes.md'),true)
  assert.equal(await allowed('computer','read','密码.txt'),false)
  assert.equal(await allowed('computer','read','notes.md',false,'wx-1'),false)
  assert.equal(await allowed('computer','page'),false)
  assert.equal(await allowed('search','search'),false)
  assert.equal(toolPermissions(db).flags().autoCode,true)
  policy.codeMode('full')
  assert.equal(policy.flags().autoCode,false)
  policy.codeMode('manual')
  assert.equal(await allowed('code','codeList'),false)
  assert.throws(()=>policy.codeMode('typo'))
  db.close()
})
test('downgrading access interrupts automatic actions but leaves manual approval alone',async()=>{
  const {policy,db}=setup()
  policy.codeMode('auto')
  const controller=new AbortController()
  await policy.guard({type:'code',tool:'codeRead',args:{file:'main.js'},runId:'desktop'},controller,async auto=>{
    assert.ok(auto())
    policy.codeMode('manual')
    assert.equal(controller.signal.aborted,true)
    return {}
  })
  db.close()
})

test('project switches and parent permissions apply independently, even with full code access',async()=>{
  for(const [tool,scope,parent] of [['searchCode','read','read'],['gitDiff','projectGit','read'],['runTests','projectCheck','read'],['screenshot','projectPreview','read'],['deleteFile','projectManage','write']]){
    const {db,policy}=setup()
    policy.codeMode('full')
    const req={type:'code',tool,runId:'test'}
    const attempt=()=>policy.guard(req,new AbortController(),async auto=>({granted:auto()}))
    const allowed=await attempt()
    assert.equal(allowed.granted,false)
    assert.ok(!allowed.autoApproved)
    policy.change(scope,false)
    assert.ok((await attempt()).error)
    policy.change(scope,true)
    policy.change(parent,false)
    assert.ok((await attempt()).error)
    db.close()
  }
})
