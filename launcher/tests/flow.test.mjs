import test from 'node:test'
import assert from 'node:assert/strict'
import ts from 'typescript'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import { FLOW_THEMES, buildThemeForPreset, detectActivePreset, resolveEffectiveTokens } from '../src/palette.ts'

function session() {
  const values = new Map()
  const src = readFileSync(new URL('../src/flow.ts',import.meta.url),'utf8')
  const js = ts.transpile(src,{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022})
  const api = {}
  runInNewContext(js, {exports:api,require:()=>({getLanguage:()=> 'en',t:String,esc:String}),
    localStorage:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)}})
  return api
}
test('FLOW counts play once, ignores preparation, keeps crash history bounded',()=>{
  const s=session()
  s.recordStatus({kind:'shaders',active:true},0)
  s.recordStatus({kind:'play',active:true},10000)
  s.recordStatus({kind:'play',active:true},20000)
  s.recordStatus({kind:'play',active:false},70000)
  assert.equal(s.played(80000),'Played · 00:01:00')
  for(let i=0;i<10;i++){
    s.recordStatus({kind:'play',active:true},80000)
    s.recordStatus({kind:'play',active:false,failed:true,crash:{likelyCause:'GPU '+i}},81000)
  }
  assert.equal(s.failures().match(/<article>/g).length,8)
  assert.doesNotMatch(s.failures(),/GPU 1</)
  assert.match(s.failures(),/GPU 9</)
  assert.equal(s.sidebar(),true)
  assert.equal(s.automatic(),false)
  s.toggleOption(true)
  s.toggleOption(false)
  assert.equal(s.sidebar(),false)
  assert.equal(s.automatic(),true)
})
test('FLOW themes survive a config round trip',()=>{
  for (const p of FLOW_THEMES) {
    const saved=JSON.parse(JSON.stringify(buildThemeForPreset(p.id)))
    assert.equal(detectActivePreset(saved),p.id)
    assert.deepEqual(resolveEffectiveTokens(saved),p.tokens)
  }
})

test('Beta is default and invalid channels cannot select an unknown feed',()=>{
  const s=session()
  assert.equal(s.channel(),'beta')
  s.chooseChannel('stable')
  s.chooseChannel('unknown')
  assert.equal(s.channel(),'stable')
  s.chooseChannel('alpha')
  assert.equal(s.channel(),'alpha')
  assert.equal(s.lite(),false)
  s.toggleLite()
  assert.equal(s.lite(),true)
  assert.equal(s.setRpcId('123456789012345678'),true)
  assert.equal(s.setRpcId('not-an-id'),false)
  assert.equal(s.rpcId(),'123456789012345678')
  s.setRpcId('')
  assert.equal(s.rpcId(),'')
})
test('activity handles midnight, weighted FPS and frame spikes over multiple windows',()=>{
  const s=session()
  const at=+new Date(2026,1,28,23,59,30)
  s.recordStatus({kind:'play',active:true},at,'Balanced')
  s.sample('times between presents over 300 frames: ... total interval 5000000 us; FLOW stats 2 23.00 11.00 1073741824 2147483648 2200000000')
  s.sample('times between presents over 100 frames: ... total interval 3000000 us; FLOW stats 4 25.00 12.00 1073741824 2147483648 2200000000')
  s.recordStatus({kind:'play',active:false},at+60000)
  const feb=s.activity(new Date(2026,1,28))
  assert.match(feb,/50.0 FPS/)
  assert.match(feb,/&gt;50 ms × 6/)
  assert.match(feb,/VRAM pressure/)
  assert.match(feb,/1% Low 23/)
  assert.match(feb,/This month · 00:00:30/)
  assert.match(s.activity(new Date(2026,2,1)),/This month · 00:00:30/)
})
