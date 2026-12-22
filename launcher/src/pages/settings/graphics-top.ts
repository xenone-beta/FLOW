import { lite } from '../../flow'
import { evaluateConfigFit, type ConfigFit } from '../../budget'
import { compactMemoryPreset, graphicsPresets, matchesPreset, presetHistory } from '../../graphics-presets'
import { t } from '../../i18n'
import { compactGpuName, displayChoice, el, formatChoiceLabel, formatSliderReadout, replaceContent, settingValue, tx } from '../../render'
import { state } from '../../state'
import { esc } from '../../ui'
import { renderFitHint } from '../../vram-fit'
import { settingCopy } from './copy'

const customHint = 'Your own mix of the settings below.'

function verdict(fit: ConfigFit, preset?: string): string {
  if (!fit.budget_gb) return t('Quality preset')
  const gpu = compactGpuName(state.hardware?.gpu)
  if (fit.verdict === 'over') {
    return preset ? t('{0} needs more VRAM than your {1} has', preset, gpu) : t('Your mix needs more VRAM than your {0} has', gpu)
  }
  // Compute advice also makes the verdict tight, without any shortage of memory.
  if (fit.reasons.some(reason => !reason.params.length)) {
    return preset ? t('{0} only just fits your {1}', preset, gpu) : t('Your mix only just fits your {0}', gpu)
  }
  return preset ? t('{0} fits your {1}', preset, gpu) : t('Your mix fits your {0}', gpu)
}

export function renderGraphicsTop(fit: ConfigFit): string {
  const presets = graphicsPresets()
  const current = presets.find(matchesPreset)
  const history = presetHistory(current?.id)
  const entry = current ?? presets.find(item => item.id === history?.id) ?? presets.find(item => item.id === 'balanced')!
  const pending = state.hardwarePending || !state.settingsLoaded
  const art = (id: string) => lite() ? "" : `<canvas width="264" height="264" data-art="${id}" aria-hidden="true"></canvas>`
  const edit = compactMemoryPreset()
  const measure = (detail: string) => evaluateConfigFit(state.hardware,
    { ...state.config, launch: { ...state.config.launch, ...edit.launch } },
    { ...state.values, ...state.pendingSettingWrites, ...edit.settings, texture_detail: detail }, state.vramObserved)
  const light = measure('1 level down')
  const preserve = light.verdict === 'fits' && light.budget_gb - light.estimated_gb >= 0.6
    && settingValue('texture_detail') !== '2 levels down'
  const next = preserve ? light : measure('2 levels down')
  const memory = !pending && fit.total_vram_gb > 0 && (fit.total_vram_gb <= 8.5 || next.estimated_gb < fit.estimated_gb)
    ? `<div class="flow-memory">
        <div><strong>FLOW · ${fit.total_vram_gb.toFixed(0)} GB</strong><small>${tx('Approx. VRAM fit')} · ${fit.estimated_gb.toFixed(1)} → ${next.estimated_gb.toFixed(1)} GB · ${formatChoiceLabel(preserve ? '1 level down' : '2 levels down')}</small></div>
        <button type="button" class="btn sm" data-action="graphics-preset" data-profile="${preserve ? 'flow-memory-light' : 'flow-memory'}"
          title="Series S · ${tx('Performance')} · ${tx('Frame generation')} OFF"
          ${state.editingProfile || next.estimated_gb >= fit.estimated_gb ? 'disabled' : ''}>${tx('Trim to fit')}</button>
      </div>` : ''
  const hint = renderFitHint(fit) + (history?.undo
    ? `<button type="button" class="link-btn" id="undo-preset" data-action="undo-preset">${tx('Undo')}</button>` : '')
  return `<div class="verdict"><h1>${esc(verdict(fit, current && t(current.label)))}</h1>${hint}</div>
    ${memory}
    <div class="looks" role="radiogroup" aria-label="${tx('Quality preset')}">
      ${presets.map(item => `<button type="button" class="look" role="radio" id="graphics-${item.id}"
        data-action="graphics-preset" data-profile="${item.id}" aria-checked="${item === current}"
        tabindex="${item === entry ? 0 : -1}"${pending ? ' disabled' : ''}>${art(item.id)}<span>${tx(item.label)}</span></button>`).join('')}
      <span class="look custom" role="radio" data-profile="custom" aria-disabled="true"
        aria-checked="${!current && !pending}"><span>${tx('Custom')}</span></span>
    </div>`
}

/** Describe a preset, or the player's own mix, in the side panel. */
export function showPreset(id?: string): void {
  const info = el('row-info')
  if (!info) return
  const presets = graphicsPresets()
  const preset = id === 'custom' ? undefined : presets.find(item => item.id === id) ?? presets.find(matchesPreset)
  document.querySelector('.setting-row.focused')?.classList.remove('focused')
  const value = (key: string) => preset?.settings[key] ?? settingValue(key)
  const textures = value('texture_detail')
  const facts: [string, string][] = [
    ['upscaler_mode', formatChoiceLabel(preset ? value('upscaler_mode') : displayChoice('upscaler_mode'))],
    ['texture_detail', formatChoiceLabel(textures === 'default' ? 'full' : textures)],
    ...['draw_scale', 'crowd_density', 'traffic_density'].map(key => [key, formatSliderReadout(key, value(key)).text] as [string, string]),
  ]
  info.dataset.preset = preset?.id ?? 'custom'
  info.innerHTML = `<h2>${tx(preset?.label ?? 'Custom')}</h2><p>${tx(preset?.hint ?? customHint)}</p>
    <dl class="costs">${facts.map(([key, text]) => `<div><dt>${tx(settingCopy[key].label)}</dt><dd>${esc(text)}</dd></div>`).join('')}</dl>`
}

// Contours encode the four quality levels without loading artwork.
function drawArt(): void {
  for (const canvas of document.querySelectorAll<HTMLCanvasElement>('.look canvas')) {
    const ctx = canvas.getContext('2d')
    if (!ctx) continue
    const level = ['max-fps', 'performance', 'balanced', 'quality'].indexOf(canvas.dataset.art!)
    ctx.strokeStyle = getComputedStyle(canvas.closest('.look')!).color
    ctx.lineWidth = 5
    ctx.globalAlpha = 0.24
    for (let i = 0; i < 4 + level * 2; i++) {
      const y = 110 + i * 15
      ctx.beginPath()
      ctx.moveTo(-10, y)
      ctx.bezierCurveTo(85, y - 120, 144, y + 40, 280, y - 95)
      ctx.stroke()
    }
  }
}

export function drawGraphicsTop(fit: ConfigFit, show: boolean): void {
  const host = el('graphics-top')
  if (!host) return
  host.hidden = !show
  replaceContent(host, show ? renderGraphicsTop(fit) : '')
  if (show) drawArt()
}
