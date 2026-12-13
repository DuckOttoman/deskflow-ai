import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { createDeskflowServer } from '../server.mjs'

const source=readFileSync(new URL('../nvidia-chat.js',import.meta.url),'utf8')
test('each output setting defaults to 262144 and can be changed independently',()=>{
  const prefs={}
  const budget=runInNewContext(source+'\noutputTokens',{prefs})
  const keys=['chatTokens','agentTokens','planTokens']
  assert.deepEqual(keys.map(budget),[262144,262144,262144])
  Object.assign(prefs,{chatTokens:'16384',agentTokens:'32768',planTokens:'8192'})
  assert.deepEqual(keys.map(budget),[16384,32768,8192])
})

for(const protocol of ['openai-chat','deskflow-chat','nvidia']){
  test(protocol+' forwards both streaming and non-streaming budgets and rejects invalid values',async()=>{
    const sent=[]
    const upstream=async(_,opts)=>{
      const body=JSON.parse(opts.body)
      sent.push([body.stream,body.max_tokens])
      if(body.stream)return new Response('data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}})
      return Response.json({answer:'ok',truncated:true,choices:[{message:{content:'ok'},finish_reason:'length'}]})
    }
    const registry=protocol==='nvidia'?null:{entries:new Map([['nemotron',{id:'nemotron',mode:'chat',model:'model',endpoint:'http://localhost',protocol}]])}
    const server=createDeskflowServer({apiKey:'fixture',registry,fetchNvidia:upstream,fetchModel:upstream})
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    try{
      const send=(stream,max_tokens)=>fetch('http://127.0.0.1:'+server.address().port+'/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:'nemotron',messages:[{role:'user',content:'test'}],stream,max_tokens})})
      assert.equal((await (await send(true,262144)).text()).trim(),'data: [DONE]')
      assert.equal((await (await send(false)).json()).truncated,true)
      assert.equal((await send(false,8192)).status,200)
      for(const limit of [-1,0,2.5,'8192',262145])assert.equal((await send(false,limit)).status,400)
      assert.deepEqual(sent,[[true,262144],[false,262144],[false,8192]])
    }finally{server.close()}
  })
}

test('stream failures expose safe retry information without upstream secrets',async()=>{
  let code='UND_ERR_CONNECT_TIMEOUT'
  const server=createDeskflowServer({apiKey:'fixture',fetchNvidia:async()=>{
    throw Object.assign(Error('private address'),{cause:{code}})
  }})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  try{
    const send=async()=>await (await fetch('http://127.0.0.1:'+server.address().port+'/api/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({model:'nemotron',messages:[{role:'user',content:'test'}],stream:true})})).json()
    assert.deepEqual(await send(),{error:'连接模型服务超时。',retryable:true})
    code='ENOTFOUND'
    const result=await send()
    assert.equal(result.retryable,false)
    assert.doesNotMatch(result.error,/private address/)
  }finally{server.close()}
})
