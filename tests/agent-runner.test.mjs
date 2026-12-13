import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const script=['nvidia-chat.js','agent-runner.js'].map(name=>readFileSync(new URL('../'+name,import.meta.url),'utf8')).join('\n')
function fixture(plan,deny=false,computer=false,code=false,readOutput='ok',verified=true,summary=messages=>messages.at(-1).content){
  const calls=[],job={steps:[],calls:0,id:'demo',model:'test',sentText:'sample'}
  const controller=new AbortController()
  const connectors=async action=>{
    if(action.type==='projectInfo')return {name:'demo',flags:{},version:1}
    if(action.type==='code'){
      calls.push(action)
      if(action.tool==='runTests'&&calls.length===1)return {failed:true,retryable:true,output:'assertion failed'}
      return action.tool==='codeEdit'?{created:'main.js',verified,output:'已写入 main.js'}:{output:action.tool==='codeRead'?readOutput:'ok'}
    }
    if(action.type==='computerInfo')return {root:'local-workspace',version:3,browser:true}
    if(action.type==='computer'){
      assert.equal(action.version,3)
      calls.push(action)
      return action.tool==='read'?{output:'unit test sample'}:{created:action.args.file,output:'ok'}
    }
    if(action.type==='list')return {rows:[{id:7,name:'allowed'},{id:8,name:'other'}]}
    if(action.type==='tools'){
      assert.equal(action.id,7)
      return {tools:[{name:'echo',schema:{required:['text']}}]}
    }
    if(deny)return {cancelled:true}
    calls.push(action)
    if(action.type==='search')return {results:[{title:'Doc',url:'https://example.org',snippet:'test'}]}
    return {output:action.args.text}
  }
  const requestNvidiaReply=async(_,messages,effort,append)=>{
    if(!messages[0].content.includes("工具调用严格分两部分")&&!messages[0].content.includes("工具调用只输出一个"))return summary(messages)
    const value=plan(JSON.parse(messages.at(-1).content))
    const raw=typeof value==='string'?value:JSON.stringify(value)
    for(let i=0;i<raw.length;i+=4)append(raw.slice(i,i+4))
    return raw
  }
  const run=runInNewContext(script+'\nrequestNvidiaReply=mockReply;runSteps',{prefs:{},document:{addEventListener(){}},window:{desktopWindow:{connectors}},save(){},refreshGenerationAnswer(){},mockReply:requestNvidiaReply,setTimeout})
  const start=(history=[])=>run(job,[{role:'system',content:'test'},...history,{role:'user',content:job.sentText}],null,()=>{},controller,{ids:[7],search:true,computer,code:code?{version:1}:null})
  return {start,calls,job,controller}
}
const call=text=>({action:'call',tool:'t1',args:{text}})
test('only allowed tools are visible and a second action uses the first result',async()=>{
  const test=fixture(({observations:o})=>o.length===2?{action:'finish'}:call(o.length?o[0].output+' two':'one'))
  assert.match(await test.start(),/one two/)
  assert.equal(test.calls.length,2)
})
test('repeated actions and unknown tools are blocked',async()=>{
  for(const [plan,count] of [[()=>call('same'),1],[()=>({...call('bad'),tool:'unknown'}),0],[()=>({...call('bad'),args:{}}),0]]){
    const test=fixture(plan)
    await test.start()
    assert.equal(test.calls.length,count)
  }
})
test('four calls maximum',async()=>{
  const test=fixture(({observations:o})=>call(String(o.length)))
  await test.start()
  assert.equal(test.calls.length,4)
})
test('denial cancels follow-up planning',async()=>{
  const test=fixture(()=>call('hello'),true)
  await assert.rejects(test.start(),{name:'AbortError'})
  assert.equal(test.calls.length,0)
})
test('search citations stay attached to the job',async()=>{
  const test=fixture(({observations:o})=>o.length?{action:'finish'}:{action:'call',tool:'search',args:{query:'docs'}})
  await test.start()
  assert.equal(test.job.sources[0].url,'https://example.org')
})

test('workspace files are opt-in and the directory path is never in the planner catalog',async()=>{
  const plan=({observations,tools})=>{
    assert.ok(!JSON.stringify(tools).includes('local-workspace'))
    if(!observations.length)return {action:'call',tool:'read',args:{file:'source.txt'}}
    if(observations.length===1)return {action:'call',tool:'write',args:{file:'report.docx',text:observations[0].output}}
    return {action:'finish'}
  }
  const off=fixture(plan)
  await off.start()
  assert.equal(off.calls.length,0)
  const on=fixture(plan,false,true)
  await on.start()
  assert.equal(on.calls[1].args.text,'unit test sample')
  assert.equal(on.calls[1].args.file,'report.docx')
})

test('streamed direct conversation needs no tool or follow-up model request',async()=>{
  let rounds=0
  const t=fixture(()=>{rounds++;return '{"action":"reply"}\n你好，有什么可以帮你？'})
  assert.equal(await t.start(),'你好，有什么可以帮你？')
  assert.equal(rounds,1)
  assert.equal(t.calls.length,0)
  assert.equal(t.job.actions.length,0)
})
test('public update and last call arrive in fragments without exposing arguments',async()=>{
  let rounds=0
  const t=fixture(()=>{rounds++;return '{"action":"call","tool":"t1","message":"我先检查一下。","last":true}\n{"text":"private-args"}'})
  await t.start()
  assert.equal(rounds,1)
  assert.equal(t.calls.length,1)
  assert.equal(t.job.actions[0].message,'我先检查一下。')
  assert.equal(t.job.actions[0].status,'已运行')
  assert.ok(!JSON.stringify(t.job.actions).includes('private-args'))
})
test('an incomplete tool request never gets dispatched',async()=>{
  const t=fixture(()=>'{"action":"call","tool":"t1","message":"测试"}\n{"text":')
  await t.start()
  assert.equal(t.calls.length,0)
})

test('a greeting skips the planner and tools',async()=>{
  const t=fixture(()=>assert.fail("planner called"))
  t.job.sentText="你好！"
  assert.equal(await t.start(),"你好！")
  assert.equal(t.calls.length,0)
})

test('one transient planning failure does not replay completed tools',async()=>{
  let attempts=0
  const t=fixture(({observations})=>{
    attempts++
    if(!observations.length)return call('first')
    if(attempts===2)throw Object.assign(Error('timeout'),{retryable:true})
    return {action:'finish'}
  })
  await t.start()
  assert.equal(t.calls.length,1)
  assert.equal(attempts,3)
})
test('abort during backoff prevents the next planning call',async()=>{
  let attempts=0
  const t=fixture(()=>{
    attempts++
    throw Object.assign(Error('timeout'),{retryable:true})
  })
  const promise=t.start()
  setTimeout(()=>t.controller.abort(),30)
  await assert.rejects(promise,{name:'AbortError'})
  assert.equal(attempts,1)
  assert.equal(t.calls.length,0)
})
test('permanent planning failure has no automatic retry',async()=>{
  let attempts=0
  const t=fixture(()=>{attempts++;throw Error('HTTP 401')})
  await assert.rejects(t.start(),/401/)
  assert.equal(attempts,1)
})

test('user-facing progress renders before the header or tool arguments are complete',()=>{
  const parse=runInNewContext(script+'\nplanningStream',{prefs:{},document:{addEventListener(){}},window:{desktopWindow:{}}})
  const changes=[]
  const stream=parse([{id:'codeRead'}],false,(_,text)=>changes.push(text),()=>assert.fail())
  const parts=['{"action":"call","tool":"codeRead","message":"我先','检查','目录。","last":false}\n','{"file":"private.js"}']
  stream.push(parts[0])
  assert.deepEqual(changes,['我先'])
  stream.push(parts[1])
  assert.equal(changes.at(-1),'我先检查')
  stream.push(parts[2])
  stream.push(parts[3])
  assert.equal(stream.finish(parts.join('')).args.file,'private.js')
  assert.equal(changes.at(-1),'我先检查目录。')
  assert.ok(!changes.join('').includes('private.js'))
})
test('partial unicode, escaped quotes and unrelated fields stay isolated',()=>{
  const partial=runInNewContext(script+'\nliveMessage',{prefs:{},document:{addEventListener(){}},window:{desktopWindow:{}}})
  const tools=[{id:'read'}]
  const start='{"action":"call","tool":"read","message":"查看'
  assert.equal(partial(start+'\\u76',tools).message,'查看')
  assert.equal(partial(start+'\\u76ee\\\"a\\\"","args":{"message":"SECRET',tools).message,'查看目"a"')
  assert.equal(partial('{"action":"call","tool":"read","args":{"message":"SECRET',tools),undefined)
})

test('code edits recover from a malformed second step without replaying the first',async()=>{
  const answers=[
    {action:'call',tool:'codeList',args:{},last:true},
    'invalid',
    {action:'call',tool:'codeRead',args:{file:'main.js'},last:true},
    {action:'call',tool:'codeEdit',args:{file:'main.js',before:'42',text:'43'},last:true}
  ]
  const t=fixture(()=>answers.shift(),false,false,true)
  t.job.sentText='请修改 main.js'
  await t.start()
  assert.deepEqual(t.calls.map(a=>a.tool),['codeList','codeRead','codeEdit'])
  assert.equal(t.job.writtenFiles[0],'main.js')
})
test('invalid instructions never result in a write or an infinite retry',async()=>{
  let n=0
  const t=fixture(()=>{n++;return 'invalid'},false,false,true)
  t.job.sentText='请修改 main.js'
  await t.start()
  assert.equal(n,2)
  assert.equal(t.calls.length,0)
  assert.match(t.job.writeNotice,/未写入/)
})
test('legacy separated arguments accept a fenced object',async()=>{
  const t=fixture(()=>'{"action":"call","tool":"codeRead","last":true}\n'+String.fromCharCode(96).repeat(3)+'json\n{"file":"main.js"}\n'+String.fromCharCode(96).repeat(3),false,false,true)
  await t.start()
  assert.equal(t.calls[0].args.file,'main.js')
})

test('separate planning steps can each recover once, keeping the full read through escaped JSON',async()=>{
  const text='"'.repeat(15000).padEnd(24250)+'aiSearch'
  let n=0
  const t=fixture(({observations})=>{
    if(++n%2)return 'invalid'
    if(n===2)return {action:'call',tool:'codeRead',file:'main.js'}
    assert.equal(observations[0].output.text,text)
    return {action:'call',tool:'codeEdit',args:{file:'main.js',before:'aiSearch',text:'newSearch'},last:true}
  },false,false,true,JSON.stringify({text,length:text.length,offset:0,complete:true,nextOffset:null}))
  t.job.sentText='修改 main.js'
  await t.start()
  assert.equal(n,4)
  assert.deepEqual(t.calls.map(a=>a.tool),['codeRead','codeEdit'])
})
test('long reads retain newest source and offsets when older text is evicted',async()=>{
  const t=fixture(({observations:o})=>{
    if(o.length===2){
      assert.equal(o[0].output.textOmitted,true)
      assert.equal(o[0].output.nextOffset,32000)
      assert.equal(o[1].output.text.length,32000)
      return {action:'finish'}
    }
    return {action:'call',tool:'codeRead',args:{file:'main.js',offset:o.length*32000}}
  },false,false,true,JSON.stringify({text:'a'.repeat(32000),nextOffset:32000,complete:false,length:90000}))
  assert.match(await t.start(),/writtenFiles/)
  assert.equal(t.calls.length,2)
})

test('developer requests and code conversations prompt to reconnect without forcing other agents into code mode',()=>{
  const needs=runInNewContext(script+'\nneedsCodeProject',{document:{addEventListener(){}},window:{}})
  assert.equal(needs('builtin-dev',true,'继续'),true)
  assert.equal(needs('',true,'继续'),true)
  assert.equal(needs('builtin-dev',false,'请修改 index.html'),true)
  assert.equal(needs('builtin-dev',false,'解释一下递归'),false)
  assert.equal(needs('builtin-web',true,'继续'),false)
})

test('a successful edit allows a fresh read of the same path for the next change',async()=>{
  const read={action:'call',tool:'codeRead',args:{file:'main.js'}}
  const edit=text=>({action:'call',tool:'codeEdit',args:{file:'main.js',before:'old',text}})
  const plan=[read,edit('button'),read,{...edit('handler'),last:true}]
  const t=fixture(({observations:o})=>{
    if(o.length===2)assert.equal(o[0].output.superseded,true)
    return plan.shift()
  },false,false,true)
  t.job.sentText='增加一项功能'
  await t.start()
  assert.deepEqual(t.calls.map(a=>a.tool),['codeRead','codeEdit','codeRead','codeEdit'])
  assert.equal(t.job.writtenFiles.length,1)
  assert.equal(t.job.writeNotice,undefined)
})
test('writes do not unlock replaying the same patch or reading unchanged files repeatedly',async()=>{
  const read=file=>({action:'call',tool:'codeRead',args:{file}})
  const edit={action:'call',tool:'codeEdit',args:{file:'main.js',before:'42',text:'43'}}
  for(const next of [read('other.js'),edit]){
    const plan=[read('other.js'),read('main.js'),edit,next]
    const t=fixture(()=>plan.shift(),false,false,true)
    await t.start()
    assert.equal(t.calls.length,3)
    assert.match(t.job.writeNotice,/已写入 main.js.*重复调用/)
  }
})

test('repeated read after fresh read reuses cached source and proceeds to the next edit',async()=>{
  const read={action:'call',tool:'codeRead',args:{file:'main.js'}}
  const edit=text=>({action:'call',tool:'codeEdit',args:{file:'main.js',before:'old',text}})
  const plan=[read,edit('first'),read,{...read,args:{file:'main.js',offset:0}},{...edit('second'),last:true}]
  const t=fixture(({readReminder,observations})=>{
    if(plan.length===1){
      assert.match(readReminder,/codeEdit/)
      assert.equal(observations.at(-1).output.text,'current')
    }
    return plan.shift()
  },false,false,true,JSON.stringify({text:'current',offset:0,complete:true}))
  t.job.sentText='优化 UI'
  assert.match(await t.start(),/"writeCount":2/)
  assert.deepEqual(t.calls.map(a=>a.tool),['codeRead','codeEdit','codeRead','codeEdit'])
})
test('persistent repeated reads stop with actual current-run write receipts',async()=>{
  const read={action:'call',tool:'codeRead',args:{file:'main.js'}}
  let n=0
  const t=fixture(()=>++n===2?{action:'call',tool:'codeEdit',args:{file:'main.js',before:'1',text:'2'}}:read,false,false,true,JSON.stringify({text:'current',offset:0}))
  t.job.sentText='优化 UI'
  assert.match(await t.start(),/本轮实际写入 1 次/)
  assert.equal(n,6)
  assert.equal(t.calls.length,3)
})

test('batch edit is dispatched once and verified once',async()=>{
  const edits=[{before:'A',text:'a'},{before:'B',text:'b'}]
  const t=fixture(()=>({action:'call',tool:'codeEdit',args:{file:'main.js',edits},last:true}),false,false,true)
  await t.start()
  assert.equal(t.calls.length,1)
  assert.equal(t.calls[0].args.edits.length,2)
  assert.equal(t.job.verifiedWrites,1)
})
test('invalid batch does not become a partial write',async()=>{
  const t=fixture(()=>({action:'call',tool:'codeEdit',args:{file:'main.js',edits:[{before:'A',text:'x'},{before:'B'}]}}),false,false,true)
  await t.start()
  assert.equal(t.calls.length,0)
})
test('code budget grows only on recent verified progress and stays capped',async()=>{
  for(const [until,expected] of [[0,16],[12,16],[13,20],[24,24]]){
    const t=fixture(({observations:o})=>o.length<until?
      {action:'call',tool:'codeEdit',args:{file:'file'+o.length+'.js',text:'let a=1'}}:
      {action:'call',tool:'codeRead',args:{file:'file'+o.length+'.js'}},false,false,true)
    await t.start()
    assert.equal(t.calls.length,expected)
  }
})
test('failed read back stops further writes and reports uncertainty',async()=>{
  const t=fixture(()=>({action:'call',tool:'codeEdit',args:{file:'main.js',text:'a'},last:true}),false,false,true,'ok',false)
  assert.match(await t.start(),/写入后无法确认/)
  assert.equal(t.calls.length,1)
  assert.equal(t.job.verifiedWrites,0)
})

test('write summary excludes previous tasks and preserves receipts on connection failure',async()=>{
  let sent
  const t=fixture(()=>({action:'call',tool:'codeEdit',args:{file:'main.js',text:'new'},last:true}),false,false,true,'ok',true,messages=>{
    sent=JSON.stringify(messages)
    throw Error('offline')
  })
  t.job.sentText='优化 UI'
  const answer=await t.start([{role:'user',content:'增加悔棋'},{role:'assistant',content:'旧任务'}])
  assert.doesNotMatch(sent,/悔棋|旧任务/)
  assert.match(sent,/优化 UI/)
  assert.match(answer,/已写入 main.js/)
  assert.equal(t.calls.length,1)
})

test('code tools reuse enabled web and MCP services without gaining document folder access',async()=>{
  const catalog=runInNewContext(script+'\nbuiltinToolCatalog',{window:{},document:{addEventListener(){}}})
  const ids=flags=>catalog({code:{},search:true},{browser:true,flags}).map(t=>t.id)
  for(const id of ['codeRead','codeEdit','searchCode','createDirectory','moveFile','deleteFile','runCommand','runTests','gitStatus','gitDiff','previewPage','screenshot','search','page'])assert.ok(ids({}).includes(id))
  assert.ok(!ids({}).includes('write'))
  assert.equal(ids({enabled:false}).length,0)
  for(const [flag,id] of [['projectManage','moveFile'],['projectPreview','previewPage'],['projectGit','gitDiff'],['projectCheck','runTests'],['page','page'],['search','search'],['write','deleteFile'],['read','runCommand']])
    assert.ok(!ids({[flag]:false}).includes(id))
  const t=fixture(({tools})=>{assert.ok(tools.some(tool=>tool.name==='echo'));return {action:'finish'}},false,false,true)
  await t.start()
})
test('can rerun a failing sandbox test after a confirmed edit',async()=>{
  const testFile={action:'call',tool:'runTests',args:{file:'main.js'}}
  const plan=[testFile,{action:'call',tool:'codeEdit',args:{file:'main.js',text:'fixed'}},{...testFile,last:true}]
  const t=fixture(()=>plan.shift(),false,false,true)
  t.job.sentText='修复并测试'
  await t.start()
  assert.deepEqual(t.calls.map(c=>c.tool),['runTests','codeEdit','runTests'])
})

test('confirmed skill installation returns the local receipt without a second model request',async()=>{
  const job={steps:[],calls:0,id:'receipt',model:'test',sentText:'安装技能'}
  let calls=0
  const run=runInNewContext(script+'\nrequestNvidiaReply=plan;requestSkillInstallation=install;runSteps',{
    prefs:{},document:{addEventListener(){}},window:{desktopWindow:{}},save(){},refreshGenerationAnswer(){},
    plan:async()=>{if(++calls>1)throw Error('offline');return JSON.stringify({action:'call',tool:'installSkill',args:{source:'local'}})},
    install:async()=>({installed:true,enabled:true,name:'frontend-design',files:2})
  })
  const reply=await run(job,[{role:'system',content:'test'},{role:'user',content:job.sentText}],null,()=>{},new AbortController(),{install:true,ids:[]})
  assert.match(reply,/已安装.*frontend-design.*2 个/)
  assert.equal(calls,1)
  assert.equal(job.calls,1)
})
