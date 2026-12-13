import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {modelRegistry,reasoningLevels,reasoningOptions} from '../model-registry.mjs'
import {createDeskflowServer} from '../server.mjs'

const entry=(host,model,protocol='openai-chat')=>({
  mode:'chat',id:'test',provider:'API',source:'cloud',label:'Test',protocol,model,endpoint:'https://'+host+'/v1/chat/completions'
})
const qwen=entry('token-plan.cn-beijing.maas.aliyuncs.com','qwen3.8-flash')
const ds=entry('api.deepseek.com','deepseek-flash')
const router=entry('openrouter.ai','openai/gpt-5.4')
test('catalog exposes only effective levels per model, protocol and endpoint',()=>{
  for(const [row,expected] of [
    [qwen,'none low medium xhigh'],[ds,'none low high max'],
    [entry('api.openai.com','gpt-5.1','openai-v1'),'none low medium high'],
    [entry('api.openai.com','gpt-5-pro','openai-v1'),''],
    [entry('test.openai.azure.com','gpt-5.4','azure-openai'),'none low medium high xhigh'],
    [entry('generativelanguage.googleapis.com','gemini-3-flash-preview'),'minimal low medium high'],
    [entry('api.moonshot.cn','kimi-k3.1-pro'),'low high max'],
    [entry('dashscope.aliyuncs.com','kimi-k3.1-pro'),'low medium high max'],
    [entry('api.z.ai','glm-5.3'),'low high max'],
    [entry('api.x.ai','grok-4.6'),'low medium high xhigh'],
    [entry('api.minimaxi.com','MiniMax-M4'),'low medium high xhigh max'],
    [entry('api.mistral.ai','mistral-large-4-0'),'low medium high'],
    [{...entry('localhost','gpt-oss:20b'),provider:'Ollama'},'low medium high'],
    [entry('api.anthropic.com','claude-sonnet-4'),''],
    [entry('api.deepseek.com.example.org','deepseek-flash'),''],
    [entry('example.org','gpt-5.1'),''],
    [entry('api.deepseek.com','unknown'),''],
    [{...ds,protocol:'deskflow-chat'},''],[{...qwen,mode:'image'},'']
  ]){
    assert.equal(reasoningLevels(row).join(' '),expected,row.model)
    assert.deepEqual(reasoningOptions(row,undefined),{})
  }
  const model=modelRegistry({models:[ds]}).publicCatalog.models[0]
  assert.deepEqual(model.reasoningLevels,['none','low','high','max'])
  assert.equal(model.endpoint,undefined)
})
for(const stream of [false,true])test('wire options and invalid level rejection, stream='+stream,async t=>{
  const sent=[]
  const registry=modelRegistry({models:[ds,{...qwen,id:'qwen'},{...router,id:'router'}]})
  const server=createDeskflowServer({registry,fetchModel:async(url,options)=>{
    sent.push(JSON.parse(options.body))
    return Response.json({choices:[{message:{content:'ok'}}]})
  }})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const post=async(model,effort)=>{
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model,messages:[{role:'user',content:'ok'}],max_tokens:128,reasoning_effort:effort,stream})})
    await r.text()
    return r.status
  }
  for(const [id,value,expected] of [
    ['test',undefined,{}],['test','none',{thinking:{type:'disabled'}}],
    ['test','high',{thinking:{type:'enabled'},reasoning_effort:'high'}],
    ['qwen','none',{reasoning_effort:'none'}],['qwen','xhigh',{reasoning_effort:'xhigh'}],
    ['router','medium',{reasoning:{effort:'medium'}}]
  ]){
    assert.equal(await post(id,value),200)
    const {messages,model,max_tokens,stream:actual,...options}=sent.pop()
    assert.equal(actual,stream)
    assert.deepEqual(options,expected)
  }
  assert.equal(await post('test','medium'),400)
  assert.equal(sent.length,0)
})
