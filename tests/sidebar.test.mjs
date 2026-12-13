import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

const source=readFileSync(new URL('../conversations.js',import.meta.url),'utf8')
const match=vm.runInNewContext('('+source.slice(source.indexOf('function sidebarMatches('),source.indexOf('function updateConversationSidebar('))+')')
const chats=[{id:'a',title:'Alpha',category:'Work',updated:1,pinnedAt:3},{id:'b',title:'Beta',updated:4}]
const jobs=[{conversation:'a',mode:'chat',prompt:'question',answer:'Hello World'},{conversation:'b',result:'world'},{conversation:'other',answer:'world'}]
test('pin order, case insensitive answers and legacy results',()=>{
  const {rows,summaries}=match(chats,jobs,'','world')
  assert.deepEqual(rows.map(r=>r.id),['a','b'])
  assert.equal(summaries.get('a').preview,'Hello World')
  assert.equal(summaries.has('other'),false)
})
test('search is scoped to the selected category and conversations',()=>{
  assert.equal(match(chats,jobs,'Work','beta').rows.length,0)
  assert.equal(match(chats,jobs,'','work').rows.length,1)
  assert.equal(match(chats.slice(1),jobs,'','hello').rows.length,0)
})
