import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

test('FLOW ships its own launcher, runtime and interface', () => {
  const script = readFileSync('../scripts/build-release.ps1', 'utf8')
  assert.match(script, /\$rootFiles = @\('flow.exe', 'flow-launcher.exe'/)
  assert.match(readFileSync('../apps/larp/Cargo.toml', 'utf8'), /name = "flow"/)
  const legacy = /vodka/i
  for (const dir of ['src', 'public']) {
    for (const path of readdirSync(dir, {recursive:true})) {
      if (/\.(ts|css|svg|html)$/.test(path)) {
        assert.doesNotMatch(readFileSync(join(dir,path), 'utf8'), legacy, path)
      }
    }
  }
  assert.doesNotMatch(readFileSync('index.html', 'utf8'), legacy)
})
