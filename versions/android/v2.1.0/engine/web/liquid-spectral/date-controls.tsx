import { useEffect, useRef, useState } from 'react'
import { GlassDateReel } from '@/components/liquid-glass/glass-date-reel'

const selector = 'input:is([type=date],[type=time],[type=datetime-local])'
const modes = {date:'date', time:'time', 'datetime-local':'datetime'} as const
type FieldType = keyof typeof modes

function localValue(type: FieldType) {
  const now = new Date()
  const two = (value: number) => String(value).padStart(2,'0')
  const date = [now.getFullYear(),two(now.getMonth()+1),two(now.getDate())].join('-')
  const time = [two(now.getHours()),two(now.getMinutes())].join(':')
  if (type==='date') return date
  if (type==='time') return time
  return date+'T'+time
}

export function DateControls() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [selection,setSelection] = useState<{field: HTMLInputElement; type: FieldType; label: string} | null>(null)
  const [draft,setDraft] = useState<string|null>(null)
  const [error,setError] = useState('')

  useEffect(()=>{
    const controls = new Map<HTMLInputElement,HTMLSpanElement>()
    function remove(field: HTMLInputElement, row: HTMLSpanElement) {
      if (field.parentElement===row) row.before(field)
      row.remove()
      controls.delete(field)
    }
    function scan() {
      for (const [field,row] of controls) {
        if (!field.isConnected || field.parentElement!==row) remove(field,row)
      }
      for (const field of document.querySelectorAll<HTMLInputElement>(selector)) {
        if (controls.has(field)) continue
        const type = field.getAttribute('type') as FieldType
        const action = type==='time' ? '选时间' : type==='date' ? '选日期' : '选择日期和时间'
        const label = field.getAttribute('aria-label') || field.labels?.[0]?.textContent?.trim() || action
        const row = document.createElement('span')
        row.className = 'spectral-date-field'
        const trigger = document.createElement('button')
        trigger.type = 'button'
        trigger.className = 'spectral-date-trigger'
        trigger.textContent = type==='datetime-local' ? '选择' : action
        trigger.setAttribute('aria-label',label===action ? action : action+'，'+label)
        trigger.setAttribute('aria-haspopup','dialog')
        trigger.addEventListener('click',()=>{
          if (field.matches(':disabled,[readonly]')) return
          trigger.focus({preventScroll:true})
          setSelection({field,type,label})
          setDraft(field.value || localValue(type))
          setError('')
        })
        field.before(row)
        row.append(field,trigger)
        controls.set(field,row)
      }
    }
    scan()
    const observer = new MutationObserver(records=>{
      if (records.some(record=>[...record.addedNodes,...record.removedNodes].some(node=>
        node instanceof Element && (node.matches(selector) || node.querySelector(selector))
      ))) scan()
    })
    observer.observe(document.body,{childList:true,subtree:true})
    return ()=>{
      observer.disconnect()
      for (const [field,row] of controls) remove(field,row)
    }
  },[])

  useEffect(()=>{
    if (selection && !dialog.current?.open) dialog.current?.showModal()
  },[selection])

  function apply() {
    if (!selection || !draft) return
    const {field,type} = selection
    if (!field.isConnected || field.matches(':disabled,[readonly]')) {
      dialog.current?.close()
      return
    }
    const probe = field.cloneNode() as HTMLInputElement
    probe.value = draft
    const belowMinimum = field.min && probe.value < field.min
    const aboveMaximum = field.max && probe.value > field.max
    if (!probe.value || !probe.validity.valid || (field.type!==type && (belowMinimum || aboveMaximum))) {
      setError(probe.validationMessage || '请选择允许的日期或时间。')
      return
    }
    if (field.value!==probe.value) {
      field.value = probe.value
      field.dispatchEvent(new Event('input',{bubbles:true}))
      field.dispatchEvent(new Event('change',{bubbles:true}))
    }
    dialog.current?.close()
  }

  return <dialog className="spectral-date-dialog" aria-labelledby="spectral-date-title" aria-describedby="spectral-date-help" ref={dialog}
    onClose={()=>setSelection(null)}>
    {selection && <>
      <h2 id="spectral-date-title">{selection.label}</h2>
      <p id="spectral-date-help">滚动、拖动或用方向键调整。</p>
      <GlassDateReel mode={modes[selection.type]} value={draft}
        onValueChange={value=>{setDraft(value);setError('')}}
        min={selection.field.min || undefined} max={selection.field.max || undefined}
        locale="zh-CN" hourCycle={24} intro={false} aria-label={selection.label}/>
      {error && <p role="alert">{error}</p>}
      <div className="spectral-date-actions">
        <button type="button" className="button secondary" onClick={()=>dialog.current?.close()}>取消</button>
        <button type="button" className="button primary" disabled={!draft} onClick={apply}>应用</button>
      </div>
    </>}
  </dialog>
}
