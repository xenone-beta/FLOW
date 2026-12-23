import { getLanguage, t } from './i18n'
import { esc } from './ui'
import type { DiagnosticStatus } from './api/diagnostics'

export function words(ru: string, en: string) { return getLanguage() === 'ru' ? ru : en }
// Only lightweight UI preferences are grouped. Covers and session data
// remain independent, so a slider never rewrites the activity history.
const preferenceKeys = ['nav','automatic','channel','lite','discord','streaming','glass','radius','compact']
const prefs:Record<string,string> = {}
try {
  const saved = JSON.parse(localStorage.getItem('flow.settings.v1') || '{}')
  for (const key of preferenceKeys) {
    const value = saved?.[key] ?? localStorage.getItem('flow.'+key)
    if (typeof value === 'string') prefs[key] = value
  }
  localStorage.setItem('flow.settings.v1', JSON.stringify(prefs))
} catch { /* use legacy values if storage was full */ }
export function read(key: string) {
  if (preferenceKeys.includes(key) && prefs[key] !== undefined) return prefs[key]
  try { return localStorage.getItem('flow.' + key) } catch { return null }
}
export function write(key: string, value: string) {
  if (preferenceKeys.includes(key)) {
    prefs[key] = value
    try { localStorage.setItem('flow.settings.v1', JSON.stringify(prefs)) } catch { /* session only */ }
  }
  try { localStorage.setItem('flow.' + key, value) } catch { /* portable storage unavailable */ }
}
export const sidebar = () => read('nav') !== 'top'
export const automatic = () => read('automatic') === 'yes'
export function preferences(windows: boolean) {
  const button = (action: string, text: string) =>
    `<button type="button" class="btn sm" data-action="${action}">${esc(text)}</button>`
  const row = (label: string, content: string) =>
    `<div class="setting-row"><div class="setting-info"><span class="setting-label">${label}</span></div><div class="setting-control-cell flow-options">${content}</div></div>`
  const slider = (key:string,label:string,min:number,max:number,base:number) =>
    row(label,`<input type="range" aria-label="${label}" data-flow-style="${key}" min="${min}" max="${max}" value="${Number(read(key)??base)}">`)
  return slider('glass',words('Непрозрачность панелей','Panel opacity'),50,100,86) +
    slider('radius',words('Скругление','Corner radius'),0,28,18) +
    row(words('Навигация','Navigation'), button('flow-nav', sidebar() ? words('Слева','Left') : words('Сверху','Top'))) +
    row(words('Обложка главной','Home cover'),button('flow-cover',words('Выбрать','Choose')) + button('flow-reset-cover',words('Сбросить','Reset'))) +
    row(words('FLOW Streaming · запас VRAM и лимиты CPU и RAM при движении','FLOW Streaming · VRAM headroom and CPU/RAM limits'),button('flow-stream', streaming()?words('Вкл','On'):words('Выкл','Off'))) +
    row(words('FLOW Lite · облегчённый интерфейс и лимит потоков','FLOW Lite · fewer effects, logs and compiler threads'),button('flow-lite', lite()?words('Вкл','On'):words('Выкл','Off'))) +
    (windows ? row(words('Канал обновлений','Update channel'),['stable','beta','alpha'].map(c=>
      `<button class="btn sm ${channel()===c?'primary':''}" aria-pressed="${channel()===c}" data-action="channel-${c}">${c.toUpperCase()}</button>`).join('')) +
      row(words('Discord RPC 2.0 · игра, шейдеры и время','Discord RPC 2.0 · game, shaders and time'),button('flow-discord',rpcId()?words('Вкл','On'):words('Выкл','Off'))) +
      row(words('Автоустановка при запуске с перезапуском FLOW','Auto-install and restart FLOW at startup'),
      button('flow-auto', automatic() ? words('Вкл','On') : words('Выкл','Off')) + button('previous-versions', t('Other versions'))) : '') +
    row(words('Последний успешный запуск','Last successful session'),button('profile-recover',words('Восстановить в новом профиле','Restore as new profile'))) +
    row(words('Настройки активного профиля · JSON','Active profile settings · JSON'), button('profile-import',t('Import profile')) + button('profile-export',t('Export profile')))
}
export function toggleOption(nav: boolean) {
  if (nav) write('nav', sidebar() ? 'top' : 'side')
  else write('automatic', automatic() ? 'no' : 'yes')
}

let activeProfile = "FLOW"
let start: number | undefined
let total = Math.max(0,Number(read('playedMs')) || 0)
let checkpoint = 0
type Failure = { time:number; cause:string; code:number|null; module:string|null; steps:string[]; duration:number }
function history(): Failure[] {
  try {
    const data = JSON.parse(read('failures') || '[]')
    return Array.isArray(data) ? data.filter(v => v && Number.isFinite(v.time) && typeof v.cause === 'string' && Array.isArray(v.steps)).slice(0,8) : []
  } catch { return [] }
}
export function recordStatus(status: DiagnosticStatus, now = Date.now(), profile = "FLOW") {
  if (status.active && status.kind === 'play') {
    if (start !== undefined) return
    start = now
    report = blankReport()
    report.stream = streaming()
    activeProfile = profile
    return true
  }
  if (start === undefined) return
  const duration = Math.max(0,now-start)
  total += duration
  if (duration>0) write('sessions',JSON.stringify([{...report,at:start,duration,failed:status.failed && !status.cancelled,profile:activeProfile},...sessions()].slice(0,200)))
  start = undefined
  write('playedMs', String(total))
  if (status.kind === 'play' && status.failed && !status.cancelled) {
    const c = status.crash
    const entry: Failure = {time:now, duration, cause:c?.likelyCause || 'The game closed unexpectedly',
      module:c?.faultingModule ?? null, code:c?.exitCode ?? null, steps:c?.nextSteps ?? []}
    write('failures', JSON.stringify([entry,...history()].slice(0,8)))
  }
  return true
}
function clock(ms:number) {
  const s = Math.floor(ms/1000)
  return [Math.floor(s/3600), Math.floor(s/60)%60,s%60].map(n=>String(n).padStart(2,'0')).join(':')
}
export function played(now = Date.now()) {
  const session = start === undefined ? 0 : Math.max(0,now-start)
  if (session && now-checkpoint >= 30000) {
    write('playedMs',String(total+session))
    checkpoint = now
  }
  return words('В игре','Played')+' · '+clock(total+session)+(start === undefined ? '' : '   /   '+words('Сеанс','Session')+' · '+clock(session))
}
export function failures() {
  const entries = history()
  if (!entries.length) return ''
  return `<details class="flow-failures"><summary>${words('Последние вылеты','Recent crashes')} · ${entries.length}</summary>${entries.map(e =>
    `<article><small>${new Date(e.time).toLocaleString()} · ${clock(e.duration)} · ${esc(String(e.module || ''))} ${e.code == null ? '' : '0x'+(e.code>>>0).toString(16).toUpperCase()}</small>
    <div>${esc(t(e.cause))}</div>${e.steps.map(x=>'<div>• '+esc(t(String(x)))+'</div>').join('')}</article>`).join('')}</details>`
}

export function channel(): string {
  const name = read('channel')
  return name === 'alpha' || name === 'stable' ? name : 'beta'
}
export function chooseChannel(value:string) {
  if (['alpha','beta','stable'].includes(value)) write('channel',value)
}
export const streaming = () => read('streaming') === 'yes'
export const toggleStreaming = () => write('streaming',streaming() ? 'no' : 'yes')
export const lite = () => read('lite') === 'yes'
export const toggleLite = () => write('lite',lite() ? 'no' : 'yes')
export const rpcId = () => read('discord') || ''
export function setRpcId(value:string) {
  if (value && (!/^[1-9]\d{16,19}$/.test(value) || BigInt(value)>18446744073709551615n)) return false
  write('discord',value)
  return true
}

function blankReport() {
  return {stream:false,frames:0,us:0,slow:0,ram:0,vram:0,pressure:0,worst1:0,worst01:0,series:[] as number[]}
}
let report = blankReport()
type Session = ReturnType<typeof blankReport> & {at:number; duration:number; failed:boolean; profile:string}
function sessions(): Session[] {
  try {
    const data = JSON.parse(read('sessions') || '[]')
    return Array.isArray(data) ? data.filter(v=>v && Array.isArray(v.series) && typeof v.profile==='string' &&
      ['at','duration','frames','us','slow','ram','vram','pressure','worst1','worst01'].every(k=>Number.isFinite(v[k]) && v[k]>=0)).slice(0,200) : []
  } catch { return [] }
}

export function sample(text:string) {
  if (start===undefined || !text.includes('times between presents over')) return
  const match = text.match(/times between presents over (\d+) frames:.*?total interval (\d+) us(?:; FLOW stats (\d+) ([\d.]+) ([\d.]+) (\d+) (\d+) (\d+))?/)
  if (!match) return
  const [frames,us,slow,one,tenth,ram,vram,budget] = match.slice(1).map(v=>Number(v ?? 0))
  if (!frames || !us || ![frames,us,slow,one,tenth,ram,vram,budget].every(Number.isFinite)) return
  report.frames+=frames
  report.us+=us
  report.slow+=slow
  report.ram=Math.max(report.ram,ram)
  report.vram=Math.max(report.vram,vram)
  if (budget) report.pressure=Math.max(report.pressure,vram/budget)
  if (one) report.worst1=Math.min(report.worst1 || one,one)
  if (tenth) report.worst01=Math.min(report.worst01 || tenth,tenth)
  report.series.push(Math.round(frames*1e6/us))
  if (report.series.length>90) report.series.shift()
}

function fps(s:Session) { return s.us ? s.frames*1e6/s.us : 0 }
function summary(s:Session, prev?:Session) {
  const rate=fps(s)
  const diff=prev && fps(prev) ? rate-fps(prev) : null
  const gb=(bytes:number)=>bytes ? (bytes/2**30).toFixed(2)+' GB' : '—'
  const points=s.series.filter(Number.isFinite).slice(-90)
  const max=Math.max(...points,1)
  const bars=points.map(v=>`<i title="${Number(v)} FPS" style="height:${Math.max(3,Math.round(v/max*100))}%"></i>`).join('')
  return `<div class="flow-report"><b>${esc(s.profile)} · ${clock(s.duration)}</b>
    ${typeof s.stream==='boolean'?'<small>Streaming · '+(s.stream?'ON':'OFF')+'</small>':''}
    ${rate ? `<strong>${rate.toFixed(1)} FPS ${diff===null ? '' : '<small>('+(diff>=0?'+':'')+diff.toFixed(1)+' FPS)</small>'}</strong>
    <div class="flow-bars" aria-label="FPS">${bars}</div>
    <small>${words('Худшие интервалы','Worst windows')} · 1% Low ${s.worst1 || '—'} · 0.1% Low ${s.worst01 || '—'}<br>
    RAM ↑ ${gb(s.ram)} · VRAM ↑ ${gb(s.vram)} · &gt;50 ms × ${s.slow} · ${(s.slow*60e6/s.us).toFixed(1)} ${words('в мин','per min')}</small>
    ${s.pressure>=.9 ? '<p>'+words('Мало свободной VRAM. Проверьте качество текстур.','VRAM pressure. Check texture detail.')+'</p>' : ''}`
    : '<small>'+words('Нет полных интервалов FPS','No complete FPS samples')+'</small>'}
    </div>`
}
let offset=0
export function shiftMonth(delta:number) { offset=Math.max(-120,Math.min(0,offset+delta)) }
export function activity(now=new Date()) {
  const log=sessions()
  const date=new Date(now.getFullYear(),now.getMonth()+offset,1)
  const end=new Date(date.getFullYear(),date.getMonth()+1,1)
  const days:number[]=[]
  for(let d=1;d<=new Date(+end-1).getDate();d++) {
    const a=+new Date(date.getFullYear(),date.getMonth(),d)
    const b=+new Date(date.getFullYear(),date.getMonth(),d+1)
    days.push(log.reduce((acc,s)=>acc+Math.max(0,Math.min(b,s.at+s.duration)-Math.max(a,s.at)),0))
  }
  const inMonth=log.filter(s=>s.at>=+date && s.at<+end)
  const pad=(date.getDay()+6)%7
  const first=inMonth[0]
  const locale=getLanguage()
  const month=date.toLocaleDateString(locale,{month:'long',year:'numeric'})
  const rows=inMonth.map(s=>`<details><summary>${new Date(s.at).toLocaleString(locale)} · ${clock(s.duration)} ${s.failed?' · '+words('Сбой','Crash'):''}</summary><div class="flow-session" data-session="${log.indexOf(s)}"></div></details>`).join('')
  return `<section class="flow-activity">
    <div><header><b>Game Activity</b><button class="btn sm" data-action="month-prev" aria-label="−1">‹</button>
    <span>${month}</span><button class="btn sm" data-action="month-next" aria-label="+1" ${offset===0?'disabled':''}>›</button></header>
    <div class="flow-days">${Array.from({length:7},(_,i)=>'<small>'+new Date(2026,0,5+i).toLocaleDateString(locale,{weekday:'short'})+'</small>').join('')}
    ${'<span></span>'.repeat(pad)}${days.map((ms,i)=>`<span title="${clock(ms)}" class="${ms>=7200000?'deep':ms?'on':''}">${i+1}</span>`).join('')}</div>
    <small>${words('За месяц','This month')} · ${clock(days.reduce((a,b)=>a+b,0))}</small></div>
    <div><header><b>FLOW Benchmark</b><small>${first?new Date(first.at).toLocaleDateString(locale):''}</small></header>
    ${first ? summary(first,log[log.indexOf(first)+1]) : '<p>'+words('После игры здесь появятся показатели сеанса.','Session metrics appear here after playing.')+'</p>'}
    </div></section>${rows?`<details class="flow-history"><summary>${words('Сеансы','Sessions')} · ${inMonth.length}</summary>${rows}</details>`:''}`
}

export function expandSession(index:number) {
  const log=sessions()
  return log[index] ? summary(log[index],log[index+1]) : ''
}
