import { test } from 'node:test'
import assert from 'node:assert/strict'
import { acceptText, ILink, trustedOrigin } from '../src/main/ilink.ts'

const binding=()=>({bot:'bot',owner:'owner',token:'test-only',host:'https://ilinkai.weixin.qq.com',cursor:'',seen:[]})
const incoming=()=>({message_id:'123',message_type:1,message_state:2,create_time_ms:10000,from_user_id:'owner',to_user_id:'bot',context_token:'ctx',item_list:[{type:1,text_item:{text:'hello'}}]})
test('binding allows a QR and PIN but requires an identified owner',async()=>{
  const client=new ILink(async(input,init)=>{
    const url=new URL(input)
    assert.equal(init.redirect,'error')
    if(url.pathname.endsWith('/get_bot_qrcode'))return Response.json({qrcode:'key',qrcode_img_content:'fixture'})
    assert.equal(url.searchParams.get('qrcode'),'key')
    const pin=url.searchParams.get('verify_code')
    if(!pin)return Response.json({status:'need_verifycode'})
    return Response.json({status:'confirmed',bot_token:'fake',ilink_bot_id:'bot',ilink_user_id:pin==='000000'?'owner':undefined})
  })
  const signal=new AbortController().signal
  const qr=await client.qr(signal)
  assert.equal((await client.poll(qr,signal)).status,'need_verifycode')
  await assert.rejects(client.poll(qr,signal,'123456'),/owner/)
  assert.equal((await client.poll(qr,signal,'000000')).binding.owner,'owner')
})
test('rejects untrusted login redirects',()=>{
  for(const host of ['https://weixin.qq.com.example.org','http://ilinkai.weixin.qq.com','https://other.test','https://x@ilinkai.weixin.qq.com'])assert.throws(()=>trustedOrigin(host))
})
test('only fresh owner text is accepted once',()=>{
  const account=binding()
  for(const diff of [{group_id:'g'},{from_user_id:'wrong'},{to_user_id:'wrong'},{message_type:2},{message_state:1},{context_token:''},{item_list:[{type:2}]},{create_time_ms:100}])
    assert.equal(acceptText(account,{...incoming(),...diff},10000),undefined)
  assert.equal(acceptText(account,incoming(),10000).text,'hello')
  assert.equal(acceptText(structuredClone(account),incoming(),10000),undefined)
})
test('opaque IDs are not rounded and expiry is detected',async()=>{
  const signal=new AbortController().signal
  const client=new ILink(async()=>new Response('{"msgs":[{"message_id":1234567890123456789}]}'))
  assert.equal((await client.updates(binding(),signal)).msgs[0].message_id,'1234567890123456789')
  await assert.rejects(new ILink(async()=>Response.json({errcode:-14})).updates(binding(),signal),/expired/)
})
test('replies are scoped to the owner and current message, never replayed on failure',async()=>{
  const sent=[]
  const client=new ILink(async(_,init)=>{
    const {msg}=JSON.parse(init.body)
    assert.equal(msg.to_user_id,'owner')
    assert.equal(msg.context_token,'ctx')
    sent.push(msg.item_list[0].text_item.text)
    return new Response('')
  })
  await client.reply(binding(),'ctx','文'.repeat(5000),new AbortController().signal)
  assert.equal(sent.length,5)
  assert.match(sent[4],/电脑端/)
  let attempts=0
  const failed=new ILink(async()=>{attempts++;return Response.json({ret:1})})
  await assert.rejects(failed.reply(binding(),'ctx','text',new AbortController().signal))
  assert.equal(attempts,1)
})
