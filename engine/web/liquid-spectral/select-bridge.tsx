import {useId,useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {
  Select,SelectContent,SelectEmpty,SelectGroup,SelectGroupLabel,SelectInput,
  SelectItem,SelectItemIndicator,SelectList,SelectTrigger,createSelectController
} from '@ui-sdk/react/select'

const eligible = 'select:not([multiple],#ai-task,[data-spectral-native])'

function fieldLabel(field:HTMLSelectElement) {
  const explicit = field.getAttribute('aria-label') ||
    field.getAttribute('aria-labelledby')?.split(/\s+/).map(id=>document.getElementById(id)?.textContent).join(' ')
  if (explicit?.trim()) return explicit.trim()
  const label = field.labels?.[0]?.cloneNode(true)
  if (label instanceof HTMLElement) {
    label.querySelectorAll('select,.spectral-select-mount').forEach(item=>item.remove())
    if (label.textContent?.trim()) return label.textContent.trim()
  }
  return field.title || '选择选项'
}

function readField(field:HTMLSelectElement) {
  const groups:{title:string,items:{id:string,label:string,disabled:boolean}[]}[] = []
  const groupNodes = new Map<HTMLOptGroupElement,typeof groups[number]>()
  let standalone:typeof groups[number]|null = null
  Array.from(field.options).forEach((option,index)=>{
    const parent = option.parentElement
    if (option.hidden || (parent instanceof HTMLOptGroupElement && parent.hidden)) return
    const item = {id:String(index),label:option.label || '空白选项',disabled:option.disabled}
    if (parent instanceof HTMLOptGroupElement) {
      standalone = null
      let group = groupNodes.get(parent)
      if (!group) { group={title:parent.label,items:[]}; groups.push(group);groupNodes.set(parent,group) }
      group.items.push({...item,disabled:item.disabled || parent.disabled})
    } else {
      if (!standalone) { standalone={title:'',items:[]}; groups.push(standalone) }
      standalone.items.push(item)
    }
  })
  return {
    groups,
    value:field.selectedIndex<0 ? null : String(field.selectedIndex),
    text:field.selectedOptions[0]?.label || '请选择',
    disabled:field.matches(':disabled'),
    required:field.required,
    label:fieldLabel(field),
    describedBy:field.getAttribute('aria-describedby')
  }
}

function SelectField({field,motion}: {field:HTMLSelectElement,motion:boolean}) {
  const [host,setHost] = useState<HTMLSpanElement|null>(null)
  const [snapshot,setSnapshot] = useState(()=>readField(field))
  const [error,setError] = useState('')
  const errorId = useId()
  const [controller] = useState(()=>createSelectController<string>())
  const trigger = useRef<HTMLButtonElement>(null)

  function refresh() {
    setSnapshot(readField(field))
    if (field.validity.valid) setError('')
  }

  useLayoutEffect(()=>{
    const wrapper = document.createElement('span')
    const priorTab = field.getAttribute('tabindex')
    const priorAria = field.getAttribute('aria-hidden')
    wrapper.className = 'spectral-select-mount'
    if (field.id) wrapper.dataset.selectFor = field.id
    field.after(wrapper)
    field.dataset.spectralSource = ''
    field.tabIndex = -1
    field.setAttribute('aria-hidden','true')
    setHost(wrapper)
    const observer = new MutationObserver(refresh)
    observer.observe(field,{subtree:true,attributes:true,childList:true,characterData:true})
    const form = field.form
    const fieldset = field.closest('fieldset')
    if (fieldset) observer.observe(fieldset,{attributes:true,attributeFilter:['disabled']})
    const mirrored = (['value','selectedIndex'] as const).filter(property=>{
      const descriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,property)
      if (!descriptor?.set || Object.hasOwn(field,property)) return false
      Object.defineProperty(field,property,{
        configurable:true,get:descriptor.get,
        set(value) {descriptor.set!.call(this,value);refresh()}
      })
      return true
    })
    const focus = ()=>{refresh();trigger.current?.focus()}
    const preventNativeActivation = (event:Event)=>{
      event.preventDefault()
      focus()
    }
    const reset = ()=>queueMicrotask(()=>{
      refresh()
      setError('')
    })
    const report = (event:Event)=>{
      event.preventDefault()
      setError(field.validity.valueMissing ? '请选择一个选项。' : field.validationMessage)
      const firstInvalid = form && Array.from(form.elements).find(control=>
        (control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement) &&
        control.willValidate && !control.validity.valid)
      if (!form || firstInvalid === field) requestAnimationFrame(()=>{
        if (!field.validity.valid) trigger.current?.focus()
      })
    }
    field.addEventListener('change',refresh)
    field.addEventListener('input',refresh)
    field.addEventListener('focus',focus)
    field.addEventListener('click',preventNativeActivation)
    field.addEventListener('pointerdown',preventNativeActivation)
    field.addEventListener('keydown',preventNativeActivation)
    field.addEventListener('invalid',report)
    form?.addEventListener('reset',reset)
    return ()=>{
      observer.disconnect()
      for (const property of mirrored) Reflect.deleteProperty(field,property)
      field.removeEventListener('change',refresh)
      field.removeEventListener('input',refresh)
      field.removeEventListener('focus',focus)
      field.removeEventListener('click',preventNativeActivation)
      field.removeEventListener('pointerdown',preventNativeActivation)
      field.removeEventListener('keydown',preventNativeActivation)
      field.removeEventListener('invalid',report)
      form?.removeEventListener('reset',reset)
      wrapper.remove()
      field.removeAttribute('data-spectral-source')
      if (priorTab===null) field.removeAttribute('tabindex'); else field.setAttribute('tabindex',priorTab)
      if (priorAria===null) field.removeAttribute('aria-hidden'); else field.setAttribute('aria-hidden',priorAria)
    }
  },[field])

  if (!host) return null
  const {groups,value,text,disabled,required,label,describedBy} = snapshot
  const items = groups.flatMap(group=>group.items)
  const searchable = items.length>7
  return createPortal(<Select<string> controller={controller} value={value} virtualFocus={!searchable} disabled={disabled || !items.length} onOpenChange={(open,details)=>{
    refresh()
    if (!open && details.reason==='escape-key') requestAnimationFrame(()=>{
      if (!controller.isOpen()) trigger.current?.focus({preventScroll:true})
    })
  }} onValueChange={next=>{
    if (next===null || Number(next)===field.selectedIndex) return
    const item = field.options[Number(next)]
    if (!item || item.disabled || item.hidden || field.matches(':disabled') ||
      (item.parentElement instanceof HTMLOptGroupElement && item.parentElement.disabled)) return
    field.selectedIndex = Number(next)
    field.dispatchEvent(new Event('input',{bubbles:true}))
    field.dispatchEvent(new Event('change',{bubbles:true}))
    refresh()
  }}>
    <SelectTrigger ref={trigger} className="spectral-select-trigger" aria-label={label}
      aria-invalid={Boolean(error) || undefined} aria-required={required}
      aria-describedby={[describedBy,error && errorId].filter(Boolean).join(' ') || undefined}
      onFocus={refresh} data-spectral-popup-trigger=""
      onKeyDownCapture={event=>{
        if (event.nativeEvent.isComposing || controller.isOpen() || !['Enter',' '].includes(event.key)) return
        event.preventDefault()
        if (!event.repeat) controller.setOpen(true,{reason:'trigger-press',event:event.nativeEvent})
      }}>
      <span>{text}</span>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5"/></svg>
    </SelectTrigger>
    {error && <span id={errorId} className="spectral-field-error" role="status">{error}</span>}
    <SelectContent className="spectral-select-popover" align="start" sideOffset={6} collisionPadding={12}
      data-spectral-popup={motion ? 'animated' : 'static'} data-glass-skip="">
      <div>
        {searchable && <SelectInput className="spectral-select-search" aria-label={'搜索'+label} placeholder="搜索选项" autoComplete="off"/>}
        <SelectList className="spectral-select-list">
          {groups.map((group,index)=>{
            const rows=group.items.map(item=><SelectItem key={item.id} value={item.id} label={item.label} disabled={item.disabled} className="spectral-select-option" data-glass-item="">
              <span>{item.label}</span><SelectItemIndicator aria-hidden="true">✓</SelectItemIndicator>
            </SelectItem>)
            return group.title ? <SelectGroup key={index}><SelectGroupLabel className="spectral-select-group">{group.title}</SelectGroupLabel>{rows}</SelectGroup>
              : <div key={index} role="presentation">{rows}</div>
          })}
          {searchable && <SelectEmpty className="spectral-select-empty">暂无匹配选项</SelectEmpty>}
        </SelectList>
      </div>
    </SelectContent>
  </Select>,host)
}

export function SelectBridge({motion}: {motion:boolean}) {
  const [fields,setFields] = useState<HTMLSelectElement[]>([])
  const keys = useRef(new WeakMap<HTMLSelectElement,number>())
  const nextKey = useRef(0)
  useLayoutEffect(()=>{
    function scan() {
      const found = Array.from(document.querySelectorAll<HTMLSelectElement>(eligible)).filter(field=>field.size<2)
      for (const field of found) if (!keys.current.has(field)) keys.current.set(field,++nextKey.current)
      setFields(current=>current.length===found.length && current.every((field,index)=>field===found[index]) ? current : found)
    }
    scan()
    const observer = new MutationObserver(changes=>{
      if (changes.some(change=>Array.from([...change.addedNodes,...change.removedNodes])
        .some(node=>node instanceof Element && (node.matches(eligible) || node.querySelector(eligible))))) scan()
    })
    observer.observe(document.body,{subtree:true,childList:true})
    return ()=>observer.disconnect()
  },[])
  return fields.map(field=><SelectField key={keys.current.get(field)} field={field} motion={motion}/>)
}
