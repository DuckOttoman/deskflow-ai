import {test} from 'node:test'
import assert from 'node:assert/strict'
import {probeModel} from '../src/main/modelProbe.ts'

const model={model:'demo',mode:'chat',protocol:'openai-chat',endpoint:'http://localhost:1234/chat',key:'private-test-value'}
test('chat checks a real completion without disclosing response or credentials',async()=>{
  const result=await probeModel(model,async(url,opts)=>{
    assert.equal(url,model.endpoint)
    assert.equal(opts.redirect,'manual')
    assert.equal(opts.method,'POST')
    assert.equal(opts.headers.Authorization,'Bearer '+model.key)
    assert.equal(JSON.parse(opts.body).model,'demo')
    return Response.json({choices:[{message:{content:'private-test-value'}}]})
  })
  assert.equal(result.state,'ok')
  assert.ok(!JSON.stringify(result).includes(model.key))
})
test('failed auth, missing model and bad responses do not look usable',async()=>{
  for(const status of [401,403,404,422,429,500,302]){
    const result=await probeModel(model,async()=>new Response(model.key,{status}))
    assert.equal(result.state,'error')
    assert.ok(!result.message.includes(model.key))
  }
  assert.equal((await probeModel(model,async()=>Response.json({choices:[]}))).state,'limited')
  assert.equal((await probeModel(model,async()=>new Response('html'))).state,'error')
})
test('image and video probes never submit generation tasks',async()=>{
  for(const mode of ['image','video']){
    const result=await probeModel({...model,mode,protocol:'media-json'},async(_,opts)=>{
      assert.equal(opts.method,'HEAD')
      assert.equal(opts.body,undefined)
      return new Response(null)
    })
    assert.equal(result.state,'limited')
  }
})
test('Forge reads options without generating',async()=>{
  const result=await probeModel({...model,mode:'image',protocol:'forge-txt2img',endpoint:'http://localhost/sdapi/v1/txt2img'},async(url,opts)=>{
    assert.equal(opts.method,'GET')
    assert.ok(url.endsWith('/sdapi/v1/options'))
    return Response.json({sd_model_checkpoint:'demo'})
  })
  assert.equal(result.state,'limited')
})
