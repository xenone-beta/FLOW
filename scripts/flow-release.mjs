import { readFileSync, appendFileSync } from 'node:fs'
const {version} = JSON.parse(readFileSync('launcher/package.json','utf8'))
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Expected x.y.z')
const [latest] = readFileSync('CHANGELOG.md','utf8').replaceAll('\r','').split(/^## /m).slice(1)
const [heading,...lines] = (latest || '').split('\n')
const notes = lines.join('\n').trim()
if (heading.split(' ')[0] !== version || !notes) throw Error('Missing current changelog entry')
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'version='+version+'\n')
console.log(notes+'\n\n**Windows x64** · Распакуйте ZIP в отдельную папку и запустите `flow-launcher.exe`. Сохраните резервную копию настроек и сохранений. Игровые файлы в комплект не входят.')
