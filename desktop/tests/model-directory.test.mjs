import {test} from 'node:test'
import assert from 'node:assert/strict'
import {discoverModels} from '../src/main/modelDirectory.ts'

const base={endpoint:'https://example.net/v1/chat/completions',key:'private-test-token'}
test('use GET on the configured service and keep only unique IDs',async()=>{
 const result=await discoverModels(base,async(url,init)=>{
   assert.equal(url,'https://example.net/v1/models')
   assert.equal(init.method,'GET')
   assert.equal(init.redirect,'manual')
   assert.equal(init.headers.Authorization,'Bearer '+base.key)
   return Response.json({data:[{id:'one'},{id:'one'},null,{id:'two'},{id:base.key}]})
 })
 assert.deepEqual(result.ids,['one','two'])
 assert.equal(result.state,'limited')
})
test('Claude pages use x-api-key and a service-relative cursor',async()=>{
 const seen=[]
 const result=await discoverModels({...base,endpoint:'https://api.anthropic.com/v1/chat/completions'},async(url,init)=>{
  assert.equal(init.headers['x-api-key'],base.key)
  seen.push(url)
  return Response.json({data:[{id:'model'+seen.length}],has_more:seen.length===1,last_id:'first'})
 })
 assert.deepEqual(seen,['https://api.anthropic.com/v1/models','https://api.anthropic.com/v1/models?after_id=first'])
 assert.deepEqual(result.ids,['model1','model2'])
})
test('handle Gemini, Azure, Qwen and Bedrock response shapes',async()=>{
 for(const [endpoint,protocol,path,data] of [
  ['https://generativelanguage.googleapis.com/v1beta/openai/chat/completions','openai-chat','/v1beta/openai/models',{models:[{name:'models/demo'}]}],
  ['https://azure.example/openai/v1/chat/completions','azure-openai','/openai/v1/models',{data:[{id:'demo'}]}],
  ['https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions','openai-chat','/compatible-mode/v1/models',{data:[{id:'demo'}]}],
  ['https://bedrock-runtime.us-east-1.amazonaws.com/','bedrock-converse','/foundation-models',{modelSummaries:[{modelId:'demo'}]}]
 ]){
   const result=await discoverModels({...base,endpoint,protocol},async(url,init)=>{
     assert.equal(new URL(url).pathname,path)
     if(protocol==='azure-openai')assert.equal(init.headers['api-key'],base.key)
     if(protocol==='bedrock-converse')assert.equal(new URL(url).hostname,'bedrock.us-east-1.amazonaws.com')
     return Response.json(data)
   })
   assert.deepEqual(result.ids,['demo'])
 }
})
test('no redirects or raw errors and no request to unsupported endpoints',async()=>{
 for(const status of [302,401,403,404,429,500]){
   const result=await discoverModels(base,async()=>new Response(base.key,{status}))
   assert.equal(result.state,'error')
   assert.ok(!result.message.includes(base.key))
 }
 let calls=0
 const result=await discoverModels({...base,endpoint:'https://example.net/unknown'},async()=>{calls++})
 assert.equal(calls,0)
 assert.equal(result.state,'error')
})
