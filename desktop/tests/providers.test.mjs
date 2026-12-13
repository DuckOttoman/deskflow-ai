import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {chatProviders} from '../src/providers.ts'
import {chatTransport,cliArgs,withConnectFallback} from '../src/main/chatTransport.ts'
import {modelRegistry,chatCompletion} from '../../model-registry.mjs'
import {probeModel} from '../src/main/modelProbe.ts'

const profile=([label,protocol,provider,endpoint,model])=>({
 id:'demo',mode:'chat',label,protocol,provider,model:model||'test-demo',endpoint:endpoint||'https://example.org/openai/v1/chat/completions',
 source:endpoint.startsWith('http:')?'local':'cloud'
})
test('all provider presets validate and have locally available marks in both composer views',()=>{
 const js=readFileSync(new URL('../../composer.js',import.meta.url),'utf8')
 const icon=runInNewContext(js.slice(js.indexOf('const brandIcons='),js.indexOf('function currentModel'))+'\nproviderLogo')
 const brands=new Set()
 for(const preset of chatProviders){
   const p=profile(preset)
   const model=modelRegistry({models:[p]},{}).publicCatalog.models[0]
   const path=icon(model.provider)
   assert.ok(existsSync(new URL('../..'+path,import.meta.url)),path)
   assert.equal(icon(model.provider+' · 云端'),path)
   if(p.provider!=='Deskflow')brands.add(path)
 }
 assert.equal(brands.size,30)
})
test('Azure and OpenAI send completion limits and use separate auth formats',async()=>{
 for(const name of ['Azure','OpenAI']){
   const p=profile(chatProviders.find(c=>c[0]===name))
   let count=0
   const transport=chatTransport(p,async(url,init)=>{
     const azure=name==='Azure'
     assert.equal(init.headers.get(azure?'api-key':'Authorization'),azure?'test':'Bearer test')
     assert.equal(init.headers.has(azure?'Authorization':'api-key'),false)
     assert.equal(JSON.parse(init.body).max_completion_tokens,64)
     count++
     return Response.json({choices:[{message:{content:'OK'}}]})
   })
   const entry={...p,key:'test',chatRequest:transport}
   assert.equal((await chatCompletion(entry,[{role:'user',content:'test'}],undefined,undefined,64)).answer,'OK')
   assert.equal((await probeModel(entry,transport)).state,'ok')
   assert.equal(count,2)
 }
})
test('Converse splits system prompt, encodes model identifier and combines response blocks',async()=>{
 const p={...profile(chatProviders.find(c=>c[0]==='AWS Bedrock Converse')),model:'model:v1'}
 p.chatRequest=chatTransport(p,async(url,init)=>{
   assert.match(String(url),/model\/model%3Av1\/converse$/)
   const data=JSON.parse(init.body)
   assert.equal(data.system[0].text,'policy')
   assert.equal(data.messages[0].content[0].text,'test')
   return Response.json({output:{message:{content:[{text:'one'},{text:'two'}]}}})
 })
 const output=await chatCompletion(p,[{role:'system',content:'policy'},{role:'user',content:'test'}])
 assert.equal(output.answer,'onetwo')
})
test('subscription model names cannot inject flags and default selection uses CLI settings',()=>{
 for(const protocol of ['codex-cli','copilot-cli']){
   assert.throws(()=>cliArgs(protocol,'--other'))
   assert.throws(()=>cliArgs(protocol,'a b'))
   assert.ok(!cliArgs(protocol,'default').some(a=>a.startsWith('--model')))
 }
})

test('desktop fallback only retries a connection timeout before an HTTPS reply',async()=>{
  let attempts=0
  const url='https://example.org/api',init={body:'{}',method:'POST'}
  const next=async(u,i)=>{attempts++;assert.equal(u,url);assert.equal(i.body,'{}');return new Response('ok')}
  const failure=code=>async()=>{throw Error('offline',{cause:{code}})}
  const send=withConnectFallback(failure('UND_ERR_CONNECT_TIMEOUT'),next)
  assert.equal((await send(url,init)).status,200)
  await assert.rejects(send(url,{...init,signal:AbortSignal.abort()}))
  await assert.rejects(send('http://localhost/api',init))
  await assert.rejects(withConnectFallback(failure('UND_ERR_SOCKET'),next)(url,init))
  await withConnectFallback(async()=>new Response(null,{status:502}),next)(url,init)
  assert.equal(attempts,1)
})
