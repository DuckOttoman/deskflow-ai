import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { createDeskflowServer } from '../server.mjs'
const script=readFileSync(new URL('../nvidia-chat.js',import.meta.url),'utf8')
const jobs=Array.from({length:110},(_,i)=>({conversation:'a',mode:'chat',prompt:'p'+i,answer:'r'+i}))
const conversation={id:'a',status:'active'}
function fixture(chatWindow){
  return runInNewContext(script+'\n;({chatMessages,fitChatHistory})',{prefs:{chatWindow},state:{jobs:[{...jobs[0],conversation:'b',answer:'private'},...jobs]}})
}
test('default history is 60 complete turns from this conversation only',()=>{
  const messages=fixture().chatMessages(conversation,'now','')
  assert.equal(messages.length,121)
  assert.equal(messages[0].content,'p59')
  assert.equal(messages.at(-2).content,'r0')
  assert.equal(messages.at(-1).content,'now')
  assert.ok(!messages.some(m=>m.content==='private'))
})
test('changing presets and adding context keeps system, newest turn and prompt',()=>{
  for(const [key,turns] of [['short',8],['standard',20],['extended',100]]){
    assert.equal(fixture(key).chatMessages(conversation,'now','').length,turns*2+1)
  }
  const messages=[{role:'system',content:'role'},{role:'user',content:'a'.repeat(30000)},{role:'assistant',content:'b'.repeat(10000)},...fixture('short').chatMessages(conversation,'now','')]
  fixture('short').fitChatHistory(messages)
  assert.equal(messages.length,18)
  assert.equal(messages[0].content,'role')
  assert.equal(messages.at(-1).content,'now')
})
test('server forwards a full 100-turn request over 1 MiB and rejects excess history',async()=>{
  const server=createDeskflowServer({apiKey:'fixture',fetchNvidia:async(_,options)=>{
    assert.equal(JSON.parse(options.body).messages.length,202)
    return Response.json({choices:[{message:{content:'ok'}}]})
  }})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  try{
    const messages=[{role:'system',content:'role'},...fixture('extended').chatMessages(conversation,'now','')]
    for(const message of messages.slice(1,-1))message.content='测'.repeat(1800)
    const send=async()=>fetch('http://127.0.0.1:'+server.address().port+'/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:'nemotron',messages})})
    assert.equal((await send()).status,200)
    messages[1].content='a'.repeat(40000)
    assert.equal((await send()).status,400)
    messages[1].content='a'
    messages.push({role:'assistant',content:'reply'},{role:'user',content:'extra'})
    assert.equal((await send()).status,400)
  }finally{server.close()}
})

test('old server rejects locally and gets one bounded fallback with the role retained',async()=>{
  const counts=[]
  const send=runInNewContext(script+'\nrequestNvidiaReply',{
    prefs:{},location:{protocol:'http:'},modelCatalog:{chat:[['mock']]},notify(){},
    fetch:async(_,opts)=>{
      const {messages}=JSON.parse(opts.body)
      counts.push(messages.length)
      assert.equal(messages[0].role,'system')
      return counts.length===1?Response.json({error:'模型或消息格式无效。'},{status:400}):Response.json({answer:'ok'})
    }
  })
  assert.equal(await send('mock',[{role:'system',content:'role'},...fixture().chatMessages(conversation,'now','')]),'ok')
  assert.deepEqual(counts,[122,42])
})
