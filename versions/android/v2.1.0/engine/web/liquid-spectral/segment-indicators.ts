const groups = '.mode-switch,.results-tabs,.notebook-tabs,.studio-mode,.inspector-tabs'
const selected = 'button:is([aria-selected=true],[aria-pressed=true],.selected,.active)'

export function observeSegmentIndicators() {
  const indicators = new Map<HTMLElement,HTMLElement>()
  let frame = 0

  function render() {
    frame = 0
    const visible = [...document.querySelectorAll<HTMLElement>(groups)]
      .filter(group=>group.getClientRects().length>0)
    for (const [group,indicator] of indicators) {
      if (visible.includes(group)) continue
      group.removeAttribute('data-spectral-segments')
      indicator.remove()
      indicators.delete(group)
    }
    for (const group of visible) {
      const active = group.querySelector<HTMLElement>(selected)
      if (!active) continue
      let indicator = indicators.get(group)
      if (!indicator) {
        indicator = document.createElement('span')
        indicator.className = 'spectral-segment-indicator'
        indicator.setAttribute('aria-hidden','true')
        group.dataset.spectralSegments = ''
        group.prepend(indicator)
        indicators.set(group,indicator)
      }
      indicator.style.translate = `${active.offsetLeft}px ${active.offsetTop}px`
      indicator.style.width = active.offsetWidth+'px'
      indicator.style.height = active.offsetHeight+'px'
    }
  }

  function update() {
    if (!frame) frame = requestAnimationFrame(render)
  }
  const observer = new MutationObserver(changes=>{
    const changed = changes.some(change=>change.target instanceof Element &&
      (change.attributeName==='hidden' || change.target.closest(groups)))
    if (changed) update()
  })
  observer.observe(document.body,{subtree:true,attributes:true,attributeFilter:['hidden','class','aria-selected','aria-pressed']})
  window.addEventListener('resize',update)
  document.addEventListener('colorlens-view',update)
  update()
  return ()=>{
    cancelAnimationFrame(frame)
    observer.disconnect()
    window.removeEventListener('resize',update)
    document.removeEventListener('colorlens-view',update)
    for (const [group,indicator] of indicators) {
      group.removeAttribute('data-spectral-segments')
      indicator.remove()
    }
  }
}
