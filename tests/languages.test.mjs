import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

const context=vm.createContext({
  window:{},document:{documentElement:{},body:{nodeType:1,matches:()=>true}},
  MutationObserver:class {observe(){} disconnect(){}}
})
for(const path of ['languages.js','locale.js']){
  vm.runInContext(readFileSync(new URL('../'+path,import.meta.url),'utf8'),context)
}
const {deskflowStrings:rows,uiLocale}=context.window
test('all interface strings have six nonempty entries and unique source labels',()=>{
  assert.equal(new Set(rows.map(row=>row[0])).size,rows.length)
  for(const row of rows){
    assert.equal(row.length,6)
    assert.ok(row.every(s=>s.trim().length))
  }
})
test('language selection, dynamic labels and fallback',()=>{
  for(const [code,label] of Object.entries({'zh-CN':'设置',en:'Settings',ko:'설정',ja:'設定',ru:'Настройки',fr:'Réglages'})){
    uiLocale.set(code)
    assert.equal(uiLocale.t('设置'),label)
    assert.ok(uiLocale.selector().includes('value="'+code+'" selected'))
    assert.equal(uiLocale.t('unmapped'), 'unmapped')
  }
  uiLocale.set('en')
  assert.equal(uiLocale.t('60 轮 · 25.6 万字符（默认）'),'60 turns · 256,000 characters (Default)')
  assert.equal(uiLocale.t('我的技能 · 2'),'My skills · 2')
  uiLocale.set('invalid')
  assert.equal(context.document.documentElement.lang,'zh-CN')
  assert.equal(uiLocale.t('设置'),'设置')
})
