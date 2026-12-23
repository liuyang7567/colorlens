import {useEffect,useState} from 'react'
import {createPortal} from 'react-dom'
import {GlassLayer} from '@/components/liquid-glass'
import {glassUsesSoftwareRendering} from '@/components/liquid-glass/engine'
import {controlGlass} from './materials'

const controls = 'button, a.button, summary, [role=tab], [role=button], [role=option], [role=menuitem]'
const ignored = ':disabled, [aria-disabled=true], [data-disabled], [aria-busy=true], [hidden], [inert], [data-spectral-popup], [data-spectral-popup-trigger], [data-measured], .studio-color-graph, .image-stage, .table-swatch'

type HoverTarget = {owner: HTMLElement; layer: HTMLElement; glow: HTMLElement; key: number; refraction: boolean}

export function ControlHover({enabled}: {enabled:boolean}) {
  const [targets,setTargets] = useState<HoverTarget[]>([])
  useEffect(()=>{
    if (!enabled) return
    const reduce = matchMedia('(prefers-reduced-motion: reduce)')
    const canHover = matchMedia('(any-hover: hover) and (any-pointer: fine)')
    let current: HoverTarget|null = null
    let leaving: HoverTarget|null = null
    let nextKey = 0
    let exitTimer = 0
    let refractionTimer = 0
    let pointerFrame = 0
    let pointerX = 0
    let pointerY = 0
    let renderedHover: HoverTarget|null = null
    let renderedExit: HoverTarget|null = null
    function hit(target: EventTarget|null) {
      return target instanceof Element ? target.closest<HTMLElement>(controls) : null
    }
    function publish() {
      // An unfinished lens can fade out with its CSS highlight. Only retain a
      // WebGL layer on exit when the pointer stayed long enough to draw it.
      const paintedExit = leaving?.layer.hasAttribute('data-glass-ready') ? leaving : null
      const hover = current?.refraction ? current : null
      if (renderedHover === hover && renderedExit === paintedExit) return
      renderedHover = hover
      renderedExit = paintedExit
      setTargets([paintedExit,hover].filter((target): target is HoverTarget => target !== null))
    }
    function remove(target: HoverTarget|null) {
      target?.owner.removeAttribute('data-spectral-light')
      target?.owner.removeAttribute('data-spectral-hover')
      target?.layer.remove()
    }
    function clearLeaving() {
      clearTimeout(exitTimer)
      remove(leaving)
      leaving = null
    }
    function leave() {
      if (!current) return
      clearTimeout(refractionTimer)
      cancelAnimationFrame(pointerFrame)
      pointerFrame = 0
      clearLeaving()
      current.owner.removeAttribute('data-spectral-hover')
      leaving = current
      current = null
      exitTimer = window.setTimeout(()=>{
        clearLeaving()
        publish()
      },240)
    }
    function detach() {
      clearLeaving()
      clearTimeout(refractionTimer)
      cancelAnimationFrame(pointerFrame)
      pointerFrame = 0
      remove(current)
      current = null
      publish()
    }
    function track(event:PointerEvent) {
      if (!current || event.pointerType!=='mouse' || event.buttons) return
      pointerX = event.clientX
      pointerY = event.clientY
      if (pointerFrame || !current.layer.isConnected) return
      pointerFrame = requestAnimationFrame(()=>{
        pointerFrame = 0
        if (!current) return
        const bounds = current.owner.getBoundingClientRect()
        current.glow.style.translate = (pointerX-bounds.left)+'px '+(pointerY-bounds.top)+'px'
      })
    }
    function over(event:PointerEvent) {
      if (!canHover.matches || event.pointerType!=='mouse' || event.buttons || document.hidden || reduce.matches) return
      const target = hit(event.target)
      if (!target || target===current?.owner || target===hit(event.relatedTarget) || target.closest(ignored)) return
      const returning = leaving?.owner===target ? leaving : null
      if (returning) {
        clearTimeout(exitTimer)
        leaving = null
      }
      leave()
      if (returning) current = returning
      else {
        const layer = document.createElement('span')
        layer.className = 'spectral-hover-layer'
        layer.dataset.glassHost = ''
        // Keep a transient lens out of other surfaces' backdrop snapshots.
        layer.dataset.glassSkip = ''
        layer.setAttribute('aria-hidden','true')
        const glow = document.createElement('span')
        glow.className = 'spectral-hover-glow'
        layer.append(glow)
        // Native controls already have a synchronous edge light. Do not insert
        // a new lens into the toolbar on every pass over adjacent buttons.
        if (!target.closest('#photo-workspace')) {
          target.dataset.spectralLight = ''
          target.append(layer)
        }
        current = {owner:target,layer,glow,key:nextKey++,refraction:false}
      }
      if (current.layer.isConnected) target.dataset.spectralHover = ''
      track(event)
      if (!current.refraction) {
        const pending = current
        // Entry light is immediate. Reserve a backdrop capture for a settled pointer.
        refractionTimer = window.setTimeout(()=>{
          if (current!==pending || !pending.owner.isConnected || pending.owner.closest(ignored)) return
          if (!pending.layer.isConnected) {
            pending.owner.dataset.spectralLight = ''
            pending.owner.dataset.spectralHover = ''
            const bounds = pending.owner.getBoundingClientRect()
            pending.glow.style.translate = (pointerX-bounds.left)+'px '+(pointerY-bounds.top)+'px'
            pending.owner.append(pending.layer)
          }
          pending.refraction = true
          publish()
        },glassUsesSoftwareRendering()?130:target.closest('#photo-workspace')?100:55)
      }
      publish()
    }
    function out(event:PointerEvent) {
      if (!current || event.pointerType!=='mouse' || hit(event.target)!==current.owner || hit(event.relatedTarget)===current.owner) return
      leave()
      publish()
    }
    function down(event:PointerEvent) {
      if (event.pointerType==='touch' && (current || leaving)) detach()
      if (current && !current.refraction) clearTimeout(refractionTimer)
    }
    document.addEventListener('pointerover',over,{passive:true})
    document.addEventListener('pointerout',out,{passive:true})
    document.addEventListener('pointermove',track,{passive:true})
    document.addEventListener('pointerdown',down,{capture:true,passive:true})
    document.addEventListener('visibilitychange',detach)
    reduce.addEventListener('change',detach)
    canHover.addEventListener('change',detach)
    return ()=>{
      document.removeEventListener('pointerover',over)
      document.removeEventListener('pointerout',out)
      document.removeEventListener('pointermove',track)
      document.removeEventListener('pointerdown',down,true)
      document.removeEventListener('visibilitychange',detach)
      reduce.removeEventListener('change',detach)
      canHover.removeEventListener('change',detach)
      detach()
    }
  },[enabled])
  return enabled && targets.map(({layer,key})=>createPortal(<GlassLayer {...controlGlass}
    optics={{...controlGlass.optics,cursorLight:!glassUsesSoftwareRendering()}}
    except="[data-spectral-light], canvas, video, #note-rich-body" live={false} swell={false} pull={false}/>,layer,key))
}
