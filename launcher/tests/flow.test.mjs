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
