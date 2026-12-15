import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { GlassButton, GlassCard, GlassLayer } from '@/components/liquid-glass'
import { GlassPopover, GlassPopoverClose, GlassPopoverContent, GlassPopoverTitle, GlassPopoverTrigger } from '@/components/liquid-glass/glass-popover'
import { GlassToaster, toast as glassToast } from '@/components/liquid-glass/glass-toast'
import { materials, softwareGlassPixelScale, workspaceOptics, type MaterialName } from './materials'
import { ControlHover } from './control-hover'
import { SelectBridge } from './select-bridge'
import { observeSegmentIndicators } from './segment-indicators'
import { DateControls } from './date-controls'
import { mountSearchClears } from './search-clear'

const root = document.documentElement
const select = (selector: string) => document.querySelector<HTMLElement>(selector)
const isVisible = (element: HTMLElement | null) => Boolean(element && !element.closest('[hidden]') && element.getClientRects().length)
const excludedBackdrop = '.image-stage, #note-rich-body, .result-content, .liquid-surface-parent > :not(.liquid-surface-slot)'
const deviceMemory = (navigator as Navigator & {deviceMemory?:number}).deviceMemory
const lowMemory = typeof deviceMemory==='number' && deviceMemory<=4
const routeSurfaces: Record<string, [string, MaterialName][]> = {
  notebook: [['.dashboard-tools h2','spectral'],['.notebook-filters','frosted'],['.note-toolbar','spectral']],
  analysis: [['#photo-workspace .image-toolbar','spectral'],['#photo-workspace .studio-mode','crystal'],['#photo-workspace .inspector-tabs','frosted'],['#instrument-workspace .method-panel','frosted']],
  snapshots: [['.snapshot-library-controls','frosted']],
  snapshot: [['#analysis-record-view .dialog-header','spectral']],
  inventory: [['#inventory-filter-form','frosted'],['.inventory-purchase-filters','crystal']],
  templates: [['.template-search-controls','frosted']],
  samples: [['#sample-filter-form','frosted']],
  equipment: [['.equipment-week-controls','frosted']],
  teams: [['#teams-page .dialog-header','frosted']],
  collaboration: [['#collaboration-page .dialog-header','frosted']],
  backup: [['#note-backup-dialog .dialog-header','frosted']],
  guide: [['#notebook-guide-dialog .dialog-header','frosted']],
  settings: [['#research-settings .dialog-header','frosted']],
}

function readWorkspace() {
  const auth = select('#cloud-auth')
  return [
    auth && !auth.hidden ? 'signed-out' : root.dataset.workspaceView || 'loading',
    select('#notebook-editor')?.hidden ? 'list' : 'editor',
    select('#photo-workspace')?.hidden ? 'instrument' : 'photo',
    select('.sidebar .nav-button[aria-current="page"]')?.id || '',
    root.dataset.workbenchNav || '',
    root.dataset.motion || '',
    document.hidden ? 'hidden' : 'visible',
    root.hasAttribute('data-glass-software') ? 'software' : 'normal',
    select('.recent-experiment')?.hidden ? 'start' : 'recent',
    matchMedia('(max-width:860px)').matches ? 'touch-layout' : 'desktop-layout',
  ].join(':')
}

function watchWorkspace(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(root,{attributes:true,attributeFilter:['data-workspace-view','data-motion','data-workbench-nav','data-glass-software']})
  for (const selector of ['#cloud-auth','#notebook-editor','#notebook-dashboard','#photo-workspace','#instrument-workspace','.recent-experiment','.sidebar nav']) {
    const target=select(selector)
    if(target) observer.observe(target,{attributes:true,subtree:selector==='.sidebar nav',attributeFilter:['hidden','aria-current']})
  }
  document.addEventListener('visibilitychange',onChange)
  window.addEventListener('resize',onChange)
  return () => { observer.disconnect(); document.removeEventListener('visibilitychange',onChange); window.removeEventListener('resize',onChange) }
}

function Surface({target, material, welcome=false, still=false, simplified=false}: {
  target:HTMLElement, material:MaterialName, welcome?:boolean, still?:boolean, simplified?:boolean
}) {
  const [slot,setSlot] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const element = document.createElement('span')
    element.className = 'liquid-surface-slot'
    // These decorations have a base background that other glass surfaces can sample.
    if (welcome || target.matches('.topbar, .sidebar .nav-button, .dashboard-tools h2')) {
      element.dataset.glassSkip = ''
    }
    element.setAttribute('aria-hidden','true')
    target.classList.add('liquid-surface-parent')
    target.setAttribute('data-glass-skip-text','')
    if (welcome) target.firstElementChild?.setAttribute('data-glass-skip','')
    if (!welcome) {
      element.dataset.glassHost = ''
      element.dataset.glassMaterial = material
    }
    target.append(element)
    setSlot(element)
    return () => {
      element.remove()
      target.classList.remove('liquid-surface-parent')
      target.removeAttribute('data-glass-skip-text')
      if (welcome) target.firstElementChild?.removeAttribute('data-glass-skip')
    }
  },[target,material,welcome])
  if (!slot) return null
  const preset = materials[material]
  return createPortal(welcome
    ? <GlassCard data-glass-material={material} className="liquid-welcome-card rounded-[20px]" tint={preset.tint} blur={preset.blur}
        optics={workspaceOptics[material]} softwarePixelScale={softwareGlassPixelScale} />
    : <GlassLayer tint={preset.tint} blur={preset.blur} optics={workspaceOptics[material]} except={excludedBackdrop}
        softwarePixelScale={softwareGlassPixelScale} swell={!still} pull={false} disabled={simplified}
        trigger=".liquid-surface-parent" />,slot)
}

function DockItem({selector, children}: {selector:string, children:React.ReactNode}) {
  const [slot,setSlot] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const container=select(selector)
    if (!container) return
    const element=document.createElement('div')
    element.className='liquid-dock'
    container.append(element)
    setSlot(element)
    return () => element.remove()
  },[selector])
  return slot ? createPortal(children,slot) : null
}

const noticeIcon = <svg aria-hidden className="optic-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M6 10a6 6 0 1 1 12 0c0 4 2 5 2 6H4c0-1 2-2 2-6Zm4 9h4"/></svg>
const infoIcon = <svg aria-hidden className="optic-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="12" cy="12" r="8.5"/><path d="M12 11v5m0-8v.5"/></svg>

type Notice = { text:string, time:string, failed:boolean }
function Notices() {
  const [notices,setNotices]=useState<Notice[]>([])
  useEffect(()=>{
    const record=(event:Event)=>{
      const {text,failed}=(event as CustomEvent<{text:string,failed:boolean}>).detail
      const time=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit'}).format(new Date())
      setNotices(current=>[{text,time,failed},...current].slice(0,8))
    }
    document.addEventListener('colorlens-feedback',record)
    return ()=>document.removeEventListener('colorlens-feedback',record)
  },[])
  return <GlassPopover cssMotion>
    <GlassPopoverTrigger aria-label="操作通知" title="操作通知" className="w-12 !px-0">{noticeIcon}</GlassPopoverTrigger>
    <GlassPopoverContent align="end" className="liquid-notices">
      <GlassPopoverTitle>操作通知</GlassPopoverTitle>
      {notices.length ? <ol aria-label="本次打开页面后的通知">{notices.map((notice,index)=>
        <li key={index}><time>{notice.time}</time><span className={notice.failed?'liquid-error':undefined}>{notice.text}</span></li>
      )}</ol> : <p>本次打开页面后暂无通知。</p>}
      {notices.length > 0 && <GlassButton onClick={()=>{
        setNotices([])
        glassToast.success('已清空本次通知')
      }}>清空本次通知</GlassButton>}
      <GlassPopoverClose variant="solid">关闭通知</GlassPopoverClose>
    </GlassPopoverContent>
  </GlassPopover>
}

const help = {
  analysis: {parent:'#analysis-view .heading-actions', title:'图像工作台操作', lines:['单图模式共享原始坐标。双图模式在相同四个标记完成配准后联动选区。','点矩形或圆形后在标注图上拖动。双指缩放，点适应画面可回到全图。选区画错时点撤销。']},
  snapshots: {parent:'.snapshot-library-controls', title:'两份快照的对比规则', lines:['选择两份已保存的快照开始对比。对比读取保存的统计。','需要核对原始图像时，打开单份快照并选择复核。']},
}

function PageHelp({page}: {page:keyof typeof help}) {
  const information=help[page]
  return <DockItem selector={information.parent}>
    <GlassPopover cssMotion>
      <GlassPopoverTrigger aria-label={information.title} title={information.title} className="w-12 !px-0">{infoIcon}</GlassPopoverTrigger>
      <GlassPopoverContent align="end" className="liquid-notices">
        <GlassPopoverTitle>{information.title}</GlassPopoverTitle>
        {information.lines.map(line=><p key={line}>{line}</p>)}
        <GlassPopoverClose variant="solid">关闭说明</GlassPopoverClose>
      </GlassPopoverContent>
    </GlassPopover>
  </DockItem>
}

function Application() {
  const [view,, mode, activeNav,, motion, visibility,renderer]=useSyncExternalStore(watchWorkspace,readWorkspace,readWorkspace).split(':')
  useEffect(()=>{
    const theme=()=>{root.dataset.theme=root.dataset.workbenchTheme || 'light'}
    theme()
    const observer=new MutationObserver(theme)
    observer.observe(root,{attributes:true,attributeFilter:['data-workbench-theme']})
    return ()=>observer.disconnect()
  },[])
  useEffect(()=>observeSegmentIndicators(),[])
  const visible = visibility==='visible'
  const photoFallback = view==='analysis' && mode==='photo' && renderer==='software'
  const detailed = visible && motion!=='reduced' && !lowMemory && !photoFallback
  const ready = view!=='signed-out' && view!=='loading'
  const localSurfaces = routeSurfaces[view] || []
  const commonSurfaces: [string, MaterialName][] = [
    ['.topbar','frosted'],
    [activeNav?'#'+activeNav:'.sidebar [aria-current="page"]','crystal'],
    ['.mobile-nav','frosted'],
  ]
  const welcome = view==='notebook' && visible
    ? ['.recent-experiment','.overview-start'].map(select).filter(isVisible)
    : []
  const reduce=motion==='reduced'
  return <>
    <ControlHover enabled={detailed}/>
    <SelectBridge motion={detailed}/>
    <DateControls/>
    {ready && <>
    {visible && [...commonSurfaces,...localSurfaces].map(([selector,material],index)=>{
      const target=select(selector)
      const simplified=photoFallback || (lowMemory && index>=commonSurfaces.length)
      return target && isVisible(target) && <Surface key={selector} target={target} material={material}
        still={reduce || selector==='#photo-workspace .image-toolbar' || selector==='.topbar' || selector==='.mobile-nav'}
        simplified={simplified}/>
    })}
    {welcome.map(target=>target && <Surface key={target.className} target={target} material="spectral" welcome still />)}
    <DockItem selector=".topbar-right"><Notices /></DockItem>
    {view in help && !(view==='analysis' && mode==='instrument') && <PageHelp key={view} page={view as keyof typeof help} />}
    <GuideNotification />
    </>}
  </>
}

function GuideNotification() {
  return <GlassToaster title="工作台提示" side="bottom" align="end" labels={{clear:'清除通知',less:'收起通知'}} gather={false} />
}

function mount() {
  const element=document.createElement('div')
  element.id='liquid-spectral-root'
  document.body.append(element)
  const renderer=createRoot(element)
  if (document.body.matches('.spectral-standalone')) {
    renderer.render(<><SelectBridge motion={false}/><DateControls/></>)
    return
  }
  mountSearchClears()
  // Business pages and the command dialog mount in earlier DOMContentLoaded listeners.
  document.addEventListener('DOMContentLoaded', mountSearchClears, {once:true})
  renderer.render(<Application />)
}

if (document.readyState==='loading') document.addEventListener('DOMContentLoaded',mount,{once:true})
else mount()
