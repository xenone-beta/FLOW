import { dashboard } from '../dashboard'
import { currentSaves } from '../api/saves'
import { played, activity, lite, words } from '../flow'
import { currentFit } from '../vram-fit'
import { renderProfileSelect } from '../profiles'
import { backendText } from '../backend-text'
import { defaultUpscalerMode, icons, outputSize } from '../controls'
import { updateFrameMetrics } from '../frameMetrics'
import { activeConsoleProfile } from '../graphics-presets'
import { getLanguage, listSeparator, t } from '../i18n'
import {
  compactGpuName,
  displayChoice,
  el,
  formatBytes,
  formatDuration,
  formatChoiceLabel,
  isNvidiaGpu,
  replaceContent,
  selectedRuntimes,
  settingValue,
  tx,
} from '../render'
import { playWhenDone, shadersReady } from '../preparation'
import { ShaderStats } from '../shaderStats'
import { state } from '../state'
import { type LogLine, type ProcessKind } from '../types'
import { esc } from '../ui'
import { type Page, views } from '../views'
import { consoleField } from './settings/presets'
import { firstRunPlayHint, firstRunReady, firstRunSubtitle, renderFirstRunSetup, showFirstRun, updateFirstRunActions } from './first-run'

function resetLiveMetrics(kind: ProcessKind): void {
  state.telemetry = { startedAt: Date.now(), fps: null, frameMs: null }
  if (kind === 'play') state.shaderResult = undefined
  if (kind === 'shaders') {
    state.shaderStats = new ShaderStats()
    state.shaderResult = undefined
  }
}

function ingestLogMetrics(line: LogLine): void {
  const text = line.text
  if (state.process?.active && state.process.kind === 'play') {
    updateFrameMetrics(state.telemetry, text)
  }
  if (state.process?.active && state.process.kind === 'shaders' && state.shaderStats.ingest(text)) updateShaderDrawer()
}

function updateShaderDrawer(): void {
  const result = el('shader-result')
  const summary = el('shader-result-text')
  if (result && summary) {
    result.hidden = !state.shaderResult || !!state.process?.active || (state.firstRunPending && state.shaderResult.interrupted)
    if (state.shaderResult) summary.textContent = state.shaderStats.summary(state.shaderResult.interrupted, t, getLanguage())
  }
  const drawer = el('shader-drawer')
  const show = !!state.process?.active && state.process.kind === 'shaders'
  if (drawer) drawer.hidden = !show
  const limitEl = el('shader-compile-limit')
  if (limitEl) {
    const limit = show ? state.shaderStats.compileLimit : null
    const notice = !limit ? '' : limit.reason === 'commit'
      ? state.boot?.platform?.requiredChecks.includes('setup')
        ? t('Memory is low. Worker limit reduced to {0}.', limit.workers)
        : t('Windows is near its commit limit. Worker limit reduced to {0}.', limit.workers)
      : t('Available RAM is low. Worker limit reduced to {0}.', limit.workers)
    limitEl.hidden = !notice
    if (limitEl.textContent !== notice) limitEl.textContent = notice
  }
  if (!show || !state.process) return

  const msgEl = el('shader-msg')
  const pctEl = el('shader-pct')
  const track = el('shader-track')
  const fill = el('shader-fill')
  const cTrans = el('shader-c-translated')
  const cCached = el('shader-c-cached')
  const cPipes = el('shader-c-pipelines')
  const cElapsed = el('shader-c-elapsed')

  const label = el('shader-counter-label')
  if (label) label.textContent = t(state.shaderStats.label)
  const done = state.process.done ?? state.shaderStats.done
  const total = state.process.total ?? state.shaderStats.total
  const hasDeterminate = done != null && total != null && total > 0
  const pct = hasDeterminate ? Math.min(100, Math.round((Math.min(done, total) / total) * 100)) : null

  if (msgEl) {
    if (hasDeterminate) {
      msgEl.textContent = state.shaderStats.compatibility ? t('Translating shaders in compatibility mode')
        : done >= total ? t('Finishing…') : t('Preparing shaders')
    } else if (!state.process.message || /^preparing shaders$/i.test(state.process.message.trim()) || /^starting/i.test(state.process.message.trim())) {
      msgEl.textContent = state.firstRunPending ? t('Scanning game shader archives…') : t('Scanning game shader archives (~1–2 min on first pass)…')
    } else {
      msgEl.textContent = backendText(state.process.message)
    }
  }

  if (pctEl) pctEl.textContent = pct != null ? `${pct}%` : '…'
  const eta = el('shader-eta')
  if (eta) {
    const elapsed = state.telemetry.startedAt ? Date.now() - state.telemetry.startedAt : 0
    eta.textContent = hasDeterminate && done > 0 && done < total && elapsed > 0
      ? t('About {0} left', formatDuration(Math.ceil(elapsed * (total - done) / done / 1000) * 1000))
      : hasDeterminate && done >= total ? t('Finishing…') : t('Estimating…')
  }
  if (track && fill) {
    if (pct == null) track.removeAttribute('aria-valuenow')
    else track.setAttribute('aria-valuenow', String(pct))
    track.classList.toggle('indeterminate', !hasDeterminate)
    fill.style.width = pct != null ? `${pct}%` : '34%'
  }

  if (cTrans) {
    cTrans.textContent =
      done != null && total != null ? t('{0} / {1}', done.toLocaleString(getLanguage()), total.toLocaleString(getLanguage())) : done != null ? done.toLocaleString(getLanguage()) : '—'
  }
  if (cCached) cCached.textContent = state.shaderStats.cached != null ? state.shaderStats.cached.toLocaleString(getLanguage()) : '—'
  if (cPipes) cPipes.textContent = state.shaderStats.pipelines != null ? state.shaderStats.pipelines.toLocaleString(getLanguage()) : '—'
  if (cElapsed) {
    cElapsed.textContent = state.telemetry.startedAt ? formatDuration(Date.now() - state.telemetry.startedAt) : '00:00'
  }
}

function isPlaying(): boolean {
  return !!state.process?.active && state.process.kind === 'play'
}

function playHeading(): [string, string] {
  if (isPlaying()) return [t('Playing'), t('Changes here apply the next time you start the game. Press F10 in game to change settings now.')]
  if (showFirstRun()) return [t('Set up FLOW'), firstRunSubtitle()]
  if (state.process?.active && state.process.kind === 'shaders') {
    return [t('Preparing shaders'), playWhenDone()
      ? t('The game starts when preparation finishes.')
      : t('You can change settings while shaders are prepared.')]
  }
  if (state.process?.crash) {
    return [t('The game closed unexpectedly'), '']
  }
  const gpu = compactGpuName(state.hardware?.gpu)
  const vram = state.hardware?.vramBytes
  return [firstRunReady() ? t('Ready to play') : firstRunPlayHint(), vram ? t('{0} · {1} VRAM', gpu, formatBytes(vram)) : gpu]
}

function renderFactsBarInner(): string {
  const { recommended, pending, verified } = selectedRuntimes()
  const checked = state.runtimesChecked && !!recommended.length
  const gameProblem = state.setupChecks.some(check => check.id === 'gamefiles' && check.status === 'bad')
  const preparing = state.process?.active && state.process.kind === 'shaders'
  const ready = shadersReady()
  const fact = (id: string, status: 'ok' | 'warn' | 'idle', label: string, detail: string, action: string, button: string): string => `
    <div class="fact-item ${status}" id="fact-${id}">
      <span class="fact-mark" aria-hidden="true">${status === 'ok' ? icons.check : status === 'warn' ? icons.warn : icons.clock}</span>
      <div><h3>${esc(label)}</h3><p><bdi>${esc(detail)}</bdi></p></div>
      <button type="button" class="btn sm${id === 'shaders' && !ready ? '' : ' ghost'}" id="fact-action-${id}" ${action}
        aria-label="${esc(label)} · ${esc(button)}">${esc(button)}</button>
    </div>`
  return [
    fact('shaders', ready ? 'ok' : 'idle', t('Shaders'),
      preparing ? t('Preparing shaders') : ready ? t('Shaders ready') : t('Not checked'),
      preparing || ready ? 'data-tab="Logs"' : 'data-process="shaders"', preparing || ready ? t('Logs') : t('Prepare shaders')),
    fact('game', gameProblem ? 'warn' : 'ok', t('Game folder'), state.config.paths.gameDir,
      'data-jump-settings="launcher" data-focus-path="gameDir"', t('Change')),
    fact('runtimes', !checked ? 'idle' : pending.length ? 'warn' : 'ok', t('Runtimes'),
      checked ? t('{0}/{1} Verified', verified, recommended.length) : t('Not checked'), 'data-tab="Runtimes"', t('Show')),
  ].join('')
}

const lastFacts = new WeakMap<HTMLElement, string>()

function updateFactsBar(): void {
  const bar = el('play-facts')
  if (!bar) return
  bar.hidden = state.tab !== 'System' || state.subTab !== 'Health'
  if (bar.hidden) return
  el('health-title')!.textContent = playHeading()[0]
  el('health-note')!.textContent = shadersReady() ? '' : t('Preparing shaders first reduces stutter in new areas.')
  const html = renderFactsBarInner()
  if (lastFacts.get(bar) !== html) {
    replaceContent(bar, html)
    lastFacts.set(bar, html)
  }
}

export function graphicsSummary(): string {
  const profile = activeConsoleProfile()
  const up = settingValue('upscaler')
  const provider = up === 'default' ? (isNvidiaGpu() ? 'dlss' : 'fsr') : up
  const mode = displayChoice('upscaler_mode')
  return [
    t(consoleField.choices!.find(([id]) => id === profile)![1]),
    provider === 'off' ? 'TAAU' :
      formatChoiceLabel(provider) + ' ' + formatChoiceLabel(mode === 'default' ? defaultUpscalerMode(state.config.launch.console) : mode),
    formatChoiceLabel(outputSize(state.config.launch.console, state.config.launch.resolution, state.hardware, state.config.launch.ultrawide)),
  ].join(listSeparator())
}

function updateQuickGraphics(): void {
  if (state.tab === 'Settings') views.drawSettingsTabContent()
  views.updateChrome()
}

export function launchNotices(): string {
  return `
      <section id="crash-card" tabindex="-1" aria-labelledby="crash-title" hidden></section>
      <div class="update-banner" id="update-banner" role="region" aria-label="${tx('FLOW update')}" hidden></div>
      <div class="callout" id="shader-result" hidden>
        <p class="callout-text" id="shader-result-text" role="status"></p>
        <button type="button" class="btn sm ghost" data-action="dismiss-shader-result">${tx('Dismiss')}</button>
      </div>
      <div class="shader-drawer" id="shader-drawer" aria-label="${tx('Shader preparation')}" hidden>
        <div class="shader-drawer-top">
          <div class="shader-drawer-title">
            <span class="shader-drawer-msg" id="shader-msg">${tx('Starting…')}</span>
          </div>
        </div>
        <p class="callout-text" id="shader-compile-limit" role="status" hidden></p>
        <dl class="shader-counters">
          <div class="shader-counter"><dt id="shader-counter-label">${tx('Processed')}</dt><dd id="shader-c-translated">—</dd></div>
          <div class="shader-counter"><dt>${tx('Cached')}</dt><dd id="shader-c-cached">—</dd></div>
          <div class="shader-counter"><dt>${tx('Pipelines')}</dt><dd id="shader-c-pipelines">—</dd></div>
          <div class="shader-counter"><dt>${tx('Elapsed')}</dt><dd id="shader-c-elapsed">00:00</dd></div>
        </dl>
      </div>

      `
}

function homeStatus(): string {
  const [heading, detail] = playHeading()
  return `<h1>${esc(heading)}</h1><p>${esc(detail)}</p>`
}

function homeMetrics(): string {
  const fit = currentFit()
  const number = (n: number) => n.toLocaleString(getLanguage(), { maximumFractionDigits: 1 })
  const value = fit.budget_gb > 0
    ? `<bdi>${number(fit.estimated_gb)} / ${tx('{0} GB',number(fit.budget_gb))}</bdi>
       <progress class="${fit.verdict}" value="${Math.min(fit.estimated_gb,fit.budget_gb)}" max="${fit.budget_gb}"></progress>`
    : tx('Not checked')
  return `<div class="flow-home-stats"><span>${tx('Graphics')}</span><strong>${esc(graphicsSummary())}</strong>
    <span>${tx('Frame rate limit')}</span><b>${esc(formatChoiceLabel(settingValue('frame_rate')))}</b></div>
    <div class="flow-home-vram"><span>${tx('Approx. VRAM fit')}</span>${value}</div>`
}

function renderHome(): string {
  if (state.firstRunPending) return renderFirstRunSetup()
  const lines = lite() ? '' : `
    <defs>
      <linearGradient id="flow-dusk" x2="0" y2="1">
        <stop stop-color="var(--accent)"/><stop offset="1" stop-color="var(--accent)" stop-opacity=".12"/>
      </linearGradient>
      <pattern id="flow-towers" width="9" height="8" patternUnits="userSpaceOnUse">
        <rect width="9" height="8" fill="var(--bg)" stroke="none"/><path d="M2 3h4" stroke="var(--accent)" stroke-opacity=".3"/>
      </pattern>
    </defs>
    <g stroke="none">
      <circle cx="451" cy="85" r="63" fill="url(#flow-dusk)"/>
      <path fill="var(--bg-elevated)" d="M0 122L180 69 230 99 300 60 461 122 564 62 600 81 700 40V180H0Z"/>
      <path fill="url(#flow-towers)" d="M0 140H178V94H220V120H260V60H278V52H286V60H301V105H318V74H350V124H374V90H392V139H497V95H525V104H550V72H566V42H574V24H578V42H593V111H621V58H660V95H700V180H0Z"/>
      <path fill="var(--bg)" d="M0 140H700V180H0Z"/>
    </g>
    <path d="M150 140H700M282 180Q290 156 433 146T376 131M640 180Q548 154 464 146T414 131" stroke-width="2"/>
    <path d="M461 180Q396 159 454 148" stroke-dasharray="9 6" stroke-width="3"/>`
  return `<section class="flow-home">
    <div class="flow-hero"><svg viewBox="0 0 700 180" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">${lines}</svg>
      <strong>FLOW / ${lite() ? "LITE" : "BETA"} · ${esc(state.boot.appVersion)}</strong><div id="flow-status">${homeStatus()}</div><div id="flow-playtime">${played()}</div>
      <button class="btn sm" hidden data-tab="Saves" id="flow-save"></button></div>
    ${dashboard()}
    <div class="flow-home-options"><label for="play-profile">${tx('Settings profile')}</label>${renderProfileSelect('play-profile')}
      <button class="btn sm" data-jump-settings="graphics">${tx('Graphics')}</button>
      <button class="btn sm" data-jump-settings="display">${tx('Display')}</button></div>
    <div id="flow-metrics">${homeMetrics()}</div>
    <div id="session-overview">${activity()}</div>
    <nav><button class="btn sm" data-jump-settings="launcher" data-focus-path="gameDir">${tx('Game folder')}</button>
      <button class="btn sm" data-tab="Runtimes">${tx('Runtimes')}</button>
      <button class="btn sm" data-process="shaders">${tx('Prepare shaders')}</button>
      <button class="btn sm" data-tab="Logs">${tx('Logs')}</button>
      <button class="btn sm" data-action="recovery-play">${words('Запуск без нативных модов','Start without native mods')}</button></nav>
  </section>`
}

function updateHome(): void {
  if (state.firstRunPending) return updateFirstRunActions()
  for (const [id, html] of [['flow-status', homeStatus()], ['flow-metrics', homeMetrics()]]) {
    const node = el(id)
    if (node && lastFacts.get(node) !== html) {
      node.innerHTML = html
      lastFacts.set(node, html)
    }
  }
}

export async function latestSave() {
  const button=el<HTMLButtonElement>('flow-save')
  const dir=state.config.paths.dataDir
  if (!button || !dir || state.process?.active) return
  const save=await currentSaves(dir).catch(()=>null)
  if (!save?.newest || !button.isConnected || state.config.paths.dataDir!==dir) return
  button.textContent=words('Сохранение','Save')+' · '+new Date(save.newest*1000).toLocaleString(getLanguage())
  button.hidden=false
}

const playPage: Page = {
  render: renderHome, restoreFocus: true, update: updateHome,
  mounted() {
    if (!lite()) {
      try {
        const cover=localStorage.getItem('flow.cover')
        const hero=document.querySelector<HTMLElement>('.flow-hero')
        if (hero && cover && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(cover)) {
          hero.style.background=`linear-gradient(90deg,var(--bg-elevated),color-mix(in srgb,var(--bg-elevated) 78%,transparent) 44%,transparent),url("${cover}") center/cover`
          hero.querySelector('svg')?.remove()
        }
      } catch {}
    }
    void latestSave()
  },
}

export {
  ingestLogMetrics,
  playPage,
  resetLiveMetrics,
  updateFactsBar,
  playHeading,
  updateQuickGraphics,
  updateShaderDrawer,
}
