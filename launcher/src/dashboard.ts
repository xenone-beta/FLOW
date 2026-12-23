import { invoke } from '@tauri-apps/api/core'
import { read, write } from './flow'
import { state } from './state'

const names = ['CPU','GPU','RAM','VRAM']
const history: number[][] = names.map(()=>[])
export function dashboard() {
  return '<div class="flow-live" dir="ltr">'+names.map(name =>
    `<div><span>${name}</span><b>—</b><svg viewBox="0 0 160 30" preserveAspectRatio="none" aria-hidden="true"><polyline/></svg></div>`).join('')+'</div>'
}

export function startDashboard() {
  let pending=false
  async function tick() {
    const node=document.querySelector('.flow-live')
    if (pending || !node || document.hidden || state.process?.active || state.flowLite) {
      if(node && (state.flowLite || state.process?.active)) node.setAttribute('hidden','')
      return
    }
    node.removeAttribute('hidden')
    pending=true
    try {
      const samples=await invoke<(number|null)[]>('dashboard_stats')
      if (!node.isConnected) return
      Array.from(node.children).forEach((card,i)=>{
        const value=samples[i]
        const ok=value!=null && Number.isFinite(value)
        card.querySelector('b')!.textContent=ok ? value.toFixed(i===3?2:0)+(i===3?' GiB':'%') : '—'
        const points=history[i]
        if (ok) points.push(value)
        else points.length=0
        if(points.length>33) points.shift()
        const scale=i===3 ? Math.max(1,...points) : 100
        card.querySelector('polyline')!.setAttribute('points',points.map((v,j)=>
          (160-5*(points.length-j-1))+','+(29-v/scale*28)).join(' '))
      })
    } catch { node.setAttribute('hidden','') }
    finally { pending=false }
  }
  void tick()
  window.setInterval(tick,2000)
}

export function applyAppearance() {
  const root=document.documentElement
  try {
    root.classList.toggle('flow-compact',read('compact')==='1')
    for (const [key,min,max,base,unit] of [['radius',0,28,18,'px'],['glass',50,100,86,'%']] as const) {
      const raw=Number(read(key)??base)
      const n=Number.isFinite(raw)? Math.min(max,Math.max(min,raw)):base
      root.style.setProperty('--flow-'+key,n+unit)
    }
  } catch { /* use CSS defaults */ }
}
export function initAppearance() {
  applyAppearance()
  document.addEventListener('input',event=>{
    const input=event.target
    if (!(input instanceof HTMLInputElement)) return
    const key=input.dataset.flowStyle
    if (key!=='glass' && key!=='radius') return
    write(key,input.value)
    applyAppearance()
  })
}
