import { getLanguage, t } from './i18n'
import { esc } from './ui'
import type { DiagnosticStatus } from './api/diagnostics'

export function words(ru: string, en: string) { return getLanguage() === 'ru' ? ru : en }
function read(key: string) {
  try { return localStorage.getItem('flow.' + key) } catch { return null }
}
function write(key: string, value: string) {
  try { localStorage.setItem('flow.' + key, value) } catch { /* portable storage unavailable */ }
}
export const sidebar = () => read('nav') !== 'top'
export const automatic = () => read('automatic') === 'yes'
export function preferences(windows: boolean) {
  const button = (action: string, text: string) =>
    `<button type="button" class="btn sm" data-action="${action}">${esc(text)}</button>`
  const row = (label: string, content: string) =>
    `<div class="setting-row"><div class="setting-info"><span class="setting-label">${label}</span></div><div class="setting-control-cell flow-options">${content}</div></div>`
  return row(words('Навигация','Navigation'), button('flow-nav', sidebar() ? words('Слева','Left') : words('Сверху','Top'))) +
    (windows ? row(words('Автоустановка при запуске с перезапуском FLOW','Auto-install and restart FLOW at startup'),
      button('flow-auto', automatic() ? words('Вкл','On') : words('Выкл','Off')) + button('previous-versions', t('Other versions'))) : '') +
    row(words('Настройки активного профиля · JSON','Active profile settings · JSON'), button('profile-import',t('Import profile')) + button('profile-export',t('Export profile')))
}
export function toggleOption(nav: boolean) {
  if (nav) write('nav', sidebar() ? 'top' : 'side')
  else write('automatic', automatic() ? 'no' : 'yes')
}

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
export function recordStatus(status: DiagnosticStatus, now = Date.now()) {
  if (status.active && status.kind === 'play') {
    start ??= now
    return
  }
  if (start === undefined) return
  const duration = Math.max(0,now-start)
  total += duration
  start = undefined
  write('playedMs', String(total))
  if (status.kind === 'play' && status.failed && !status.cancelled) {
    const c = status.crash
    const entry: Failure = {time:now, duration, cause:c?.likelyCause || 'The game closed unexpectedly',
      module:c?.faultingModule ?? null, code:c?.exitCode ?? null, steps:c?.nextSteps ?? []}
    write('failures', JSON.stringify([entry,...history()].slice(0,8)))
  }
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
